// Structure inspection of a PDF with pdf-lib: outline, internal links, Info, XMP.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
  type PDFObject,
} from '@cantoo/pdf-lib';

export interface OutlineItem {
  title: string;
  level: number;
  pageIndex: number | null;
}

export interface LinkInfo {
  pageIndex: number;
  /** Target page index, or null when it could not be resolved. */
  targetPage: number | null;
}

export interface Inspection {
  pageCount: number;
  outline: OutlineItem[];
  internalLinks: LinkInfo[];
  /** Raw Info dictionary entries as PDF syntax strings, e.g. Title -> "(Hello)". */
  info: Record<string, string>;
  xmp: Uint8Array | null;
}

function decodeTitle(obj: PDFObject | undefined): string {
  if (obj instanceof PDFString || obj instanceof PDFHexString) return obj.decodeText();
  return obj ? obj.toString() : '';
}

export async function inspect(bytes: Uint8Array): Promise<Inspection> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const ctx = doc.context;
  const pages = doc.getPages();
  const pageIndexOfRef = new Map<string, number>();
  pages.forEach((p, i) => pageIndexOfRef.set(p.ref.toString(), i));

  const destArrayToPage = (arr: PDFArray | undefined): number | null => {
    const first = arr?.get(0);
    if (first instanceof PDFRef) return pageIndexOfRef.get(first.toString()) ?? null;
    return null;
  };

  const lookupNamedDest = (name: string): PDFArray | undefined => {
    const dests = doc.catalog.lookupMaybe(PDFName.of('Dests'), PDFDict);
    const direct = dests?.lookup(PDFName.of(name));
    if (direct instanceof PDFArray) return direct;
    if (direct instanceof PDFDict) return direct.lookupMaybe(PDFName.of('D'), PDFArray);
    // Name tree under /Names /Dests
    const tree = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)?.lookupMaybe(PDFName.of('Dests'), PDFDict);
    const search = (node: PDFDict | undefined): PDFArray | undefined => {
      if (!node) return undefined;
      const names = node.lookupMaybe(PDFName.of('Names'), PDFArray);
      if (names) {
        for (let i = 0; i + 1 < names.size(); i += 2) {
          const k = names.lookup(i);
          if ((k instanceof PDFString || k instanceof PDFHexString) && k.decodeText() === name) {
            const v = names.lookup(i + 1);
            if (v instanceof PDFArray) return v;
            if (v instanceof PDFDict) return v.lookupMaybe(PDFName.of('D'), PDFArray);
          }
        }
      }
      const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
      for (let i = 0; kids && i < kids.size(); i++) {
        const found = search(kids.lookup(i, PDFDict));
        if (found) return found;
      }
      return undefined;
    };
    return search(tree);
  };

  const resolveDest = (dest: PDFObject | undefined): number | null => {
    if (!dest) return null;
    if (dest instanceof PDFArray) return destArrayToPage(dest);
    if (dest instanceof PDFName) return destArrayToPage(lookupNamedDest(dest.decodeText()));
    if (dest instanceof PDFString || dest instanceof PDFHexString) return destArrayToPage(lookupNamedDest(dest.decodeText()));
    return null;
  };

  const destOf = (item: PDFDict): PDFObject | undefined => {
    const direct = item.lookup(PDFName.of('Dest'));
    if (direct) return direct;
    const action = item.lookupMaybe(PDFName.of('A'), PDFDict);
    if (action?.get(PDFName.of('S'))?.toString() === '/GoTo') return action.lookup(PDFName.of('D'));
    return undefined;
  };

  // Outline: walk /First /Next, depth first.
  const outline: OutlineItem[] = [];
  const walk = (first: PDFObject | undefined, level: number) => {
    let ref: PDFObject | undefined = first;
    while (ref) {
      const item = ctx.lookup(ref, PDFDict);
      outline.push({ title: decodeTitle(item.lookup(PDFName.of('Title'))), level, pageIndex: resolveDest(destOf(item)) });
      const child = item.get(PDFName.of('First'));
      if (child) walk(child, level + 1);
      ref = item.get(PDFName.of('Next'));
    }
  };
  const outlines = doc.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  if (outlines?.get(PDFName.of('First'))) walk(outlines.get(PDFName.of('First')), 0);

  // Internal links: Link annotations with /Dest or a GoTo action.
  const internalLinks: LinkInfo[] = [];
  pages.forEach((page, pageIndex) => {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    for (let i = 0; annots && i < annots.size(); i++) {
      const a = annots.lookup(i, PDFDict);
      if (a.get(PDFName.of('Subtype'))?.toString() !== '/Link') continue;
      const dest = destOf(a);
      if (dest) internalLinks.push({ pageIndex, targetPage: resolveDest(dest) });
    }
  });

  const info: Record<string, string> = {};
  const infoRef = ctx.trailerInfo.Info;
  const infoDict = infoRef ? ctx.lookupMaybe(infoRef, PDFDict) : undefined;
  if (infoDict) {
    for (const [k, v] of infoDict.entries()) info[k.decodeText()] = ctx.lookup(v)?.toString() ?? '';
  }

  let xmp: Uint8Array | null = null;
  const meta = doc.catalog.lookup(PDFName.of('Metadata'));
  if (meta instanceof PDFRawStream) xmp = meta.getContents().slice();

  return { pageCount: pages.length, outline, internalLinks, info, xmp };
}

/** Number of Image XObjects referenced by each page's resources. */
export async function imageCounts(bytes: Uint8Array): Promise<number[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.getPages().map((page) => {
    const xobjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    let n = 0;
    for (const [, ref] of xobjects?.entries() ?? []) {
      const obj = doc.context.lookup(ref);
      const dict = obj instanceof PDFRawStream ? obj.dict : undefined;
      if (dict?.get(PDFName.of('Subtype'))?.toString() === '/Image') n++;
    }
    return n;
  });
}
