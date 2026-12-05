// Fixtures and helpers for the kit package round trip (task 9.2): a kit with letterhead PDFs is
// exported as a `.brandkit.json`, imported into a second "vault" (a map of kit files), and stamped
// again. Neutral sample data only.
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRef,
  PDFRawStream,
  drawObject,
  fill,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setFillingRgbColor,
} from '@cantoo/pdf-lib';
import {
  isAllowedPackagePath,
  isPackageSchemaSupported,
  isTextPackagePath,
  packKit,
  parseKit,
  serializeKit,
  stampPdf,
  unpackKit,
  type Kit,
  type StampContext,
  type StampResult,
} from '../../src/core';
import { base64ToBytes, bytesToBase64 } from '../../src/core/kit-package';
import { makeTemplate, type TemplateSpec } from './letterhead-fixtures';

/** The files of a kit folder, by path relative to the kit folder. What a vault holds for one kit. */
export type KitFiles = Map<string, Uint8Array>;

/**
 * A letterhead template as real exporters make it: its page uses a Form XObject of its own, so the
 * template has more forms than the one the stamp adds for it.
 */
export async function makeTemplateWithNestedForm(spec: TemplateSpec = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await makeTemplate(spec), { updateMetadata: false });
  const page = doc.getPages()[0]!;
  const form = doc.context.register(
    doc.context.formXObject([setFillingRgbColor(0.8, 0.8, 0.8), rectangle(0, 0, 80, 20), fill()], {
      BBox: [0, 0, 80, 20],
      Resources: doc.context.obj({}),
    }),
  );
  const name = page.node.newXObject('Nested', form);
  page.pushOperators(pushGraphicsState(), drawObject(name), popGraphicsState());
  return doc.save();
}

/** Form XObjects that the pages' own resources refer to (the template forms the stamp added), each counted once. */
export async function pageFormCount(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const seen = new Set<string>();
  for (const page of doc.getPages()) {
    const xobjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!xobjects) continue;
    for (const key of xobjects.keys()) {
      const ref = xobjects.get(key);
      const object = ref instanceof PDFRef ? doc.context.lookup(ref) : ref;
      if (object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) {
        seen.add(ref instanceof PDFRef ? ref.toString() : key.toString());
      }
    }
  }
  return seen.size;
}

/** Every Form XObject in the file, nested ones included. */
export async function allFormCount(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  let count = 0;
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) count++;
  }
  return count;
}

/** The export step of the kit sharing flow (`exportKitFlow`): the files of the kit folder into a package. */
export function exportKit(kit: Kit, body: string, files: KitFiles): string {
  const packaged = [...files]
    .filter(([path]) => isAllowedPackagePath(path))
    .map(([path, data]) =>
      isTextPackagePath(path) ? { path, text: new TextDecoder().decode(data) } : { path, base64: bytesToBase64(data) },
    );
  return packKit(serializeKit(kit), body, packaged);
}

/** The import step (`importKitFlow`): the kit and the files that land in the second vault. */
export function importKit(json: string): { kit: Kit; files: KitFiles; error: string | null } {
  const { pkg, error } = unpackKit(json);
  if (!pkg || error) throw new Error(error ?? 'no package');
  if (!isPackageSchemaSupported(pkg.kitSchema)) throw new Error('newer schema');
  const parsed = parseKit(pkg.kit);
  const files: KitFiles = new Map();
  for (const f of pkg.files.filter((entry) => isAllowedPackagePath(entry.path))) {
    files.set(f.path, 'base64' in f ? (base64ToBytes(f.base64) as Uint8Array) : new TextEncoder().encode(f.text));
  }
  return { kit: parsed.kit, files, error: null };
}

/** The stamp of a kit read from a kit folder: what `prepareStamp` does with the letterhead paths. */
export function stampFromKitFiles(input: Uint8Array, kit: Kit, files: KitFiles, ctx: StampContext): Promise<StampResult> {
  const assets: { letterhead?: Uint8Array; letterheadFirst?: Uint8Array } = {};
  const later = kit.letterhead === '' ? undefined : files.get(kit.letterhead);
  const first = kit['letterhead-first'] === '' ? undefined : files.get(kit['letterhead-first']);
  if (later) assets.letterhead = later;
  if (first) assets.letterheadFirst = first;
  return stampPdf(input, kit, assets, ctx);
}
