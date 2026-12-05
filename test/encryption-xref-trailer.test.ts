// An UNCOMPRESSED cross-reference stream of an encrypted file (workaround A of TRD §5.5.4). The standard
// never encrypts that stream, but the library's decrypting parse decrypts the strings of its dictionary,
// so the trailer's /ID and a direct /Info arrive as decrypted plaintext, which was then written raw into
// the unlocked file: a crafted value could close the string and add trailer keys. The trailer entries of
// the unlocked file must be the ones the raw pass reads, byte for byte.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { unlockPdf } from '../src/core';
import { ascii, concatBytes, includesBytes, lastIndexOfBytes } from './helpers/bytes';
import { ALL_PERMISSIONS, type ProtectedAlgorithm } from './helpers/fixtures';
import { OPEN_PASSWORD, escapeLiteral, textBytes } from './helpers/literal-fixtures';

const LOAD = { updateMetadata: false } as const;
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

type Variant = 'id-literal' | 'info-plain' | 'info-injection' | 'hex-control';
const VARIANTS: Variant[] = ['id-literal', 'info-plain', 'info-injection', 'hex-control'];
const PLAIN_TITLE = 'Smile :) C:\\temp';

function bytesOf(value: unknown): Uint8Array {
  if (value instanceof PDFString || value instanceof PDFHexString) return value.asBytes();
  throw new Error('not a string');
}

/**
 * An AES or RC4 file whose trailer is an uncompressed cross-reference stream (no /Filter, no object
 * streams), built by hand: the classic table of a normal save is cut off and replaced. The payload is
 * sealed with the stream's own key, as a reader that decrypts it expects, and a strict reader never
 * needs it. `variant` decides what the stream dictionary holds:
 * - `id-literal`: /ID is [true id, a LITERAL sealed so that the library's decryption yields `x)]/Root N 0 R/Foo[(y`];
 * - `info-plain`: a direct /Info whose Title is the plain text in a literal (what a conforming writer leaves);
 * - `info-injection`: a direct /Info whose literal Title is sealed so that decryption yields `x)>>/Root N 0 R/Foo(y`;
 * - `hex-control`: hex strings only, in the clear.
 */
async function makeUncompressedXRefPdf(algorithm: ProtectedAlgorithm, variant: Variant): Promise<Uint8Array> {
  const doc = await PDFDocument.create(LOAD);
  doc.addPage([595, 842]);
  const ctx = doc.context;
  const pages = doc.catalog.get(PDFName.of('Pages'));
  const decoy = ctx.register(ctx.obj({ Type: 'Catalog', Pages: pages }));
  doc.encrypt({ userPassword: OPEN_PASSWORD, ownerPassword: 'o', permissions: ALL_PERMISSIONS, algorithm, allowWeakCryptography: algorithm.startsWith('RC4') });
  const security = ctx.security;
  if (!security) throw new Error('encrypt() did not set up the security handler');
  const saved = await doc.save({ useObjectStreams: false });
  const head = saved.slice(0, lastIndexOfBytes(saved, '\nxref') + 1);

  const root = ctx.trailerInfo.Root as PDFRef;
  const encrypt = ctx.trailerInfo.Encrypt as PDFRef;
  const id0 = bytesOf((ctx.trailerInfo.ID as PDFArray).get(0));
  const number = ctx.largestObjectNumber + 1;
  const sealWith = (bytes: Uint8Array): Uint8Array => security.getEncryptFn(number, 0)(bytes);
  const literal = (text: string): string => `(${escapeLiteral(sealWith(textBytes(text)))})`;

  const id1 = variant === 'id-literal' ? literal(`x)]/Root ${decoy.objectNumber} 0 R/Foo[(y`) : `<${hex(id0)}>`;
  const info =
    variant === 'info-plain'
      ? `/Info << /Title (${escapeLiteral(textBytes(PLAIN_TITLE))}) >>`
      : variant === 'info-injection'
        ? `/Info << /Title ${literal(`x)>>/Root ${decoy.objectNumber} 0 R/Foo(y`)} >>`
        : variant === 'hex-control'
          ? `/Info << /Title <${hex(textBytes(PLAIN_TITLE))}> >>`
          : '';
  const payload = sealWith(new Uint8Array((number + 1) * 4)); // every entry "free": the parser ignores the offsets anyway
  const text =
    `${number} 0 obj\n<< /Type /XRef /Size ${number + 1} /W [1 2 1] /Root ${root.objectNumber} 0 R /Encrypt ${encrypt.objectNumber} 0 R ` +
    `/ID [<${hex(id0)}> ${id1}] ${info} /Length ${payload.length} >>\nstream\n`;
  const tail = `\nendstream\nendobj\nstartxref\n${head.length}\n%%EOF\n`;
  return concatBytes(head, ascii(text), payload, ascii(tail));
}

/** The trailer entries of a file, read the same way for the source (raw pass) and the unlocked file. */
async function readTrailer(bytes: Uint8Array, raw: boolean): Promise<{ root: string; ids: string[]; info: Record<string, string> | undefined }> {
  const doc = await PDFDocument.load(bytes, raw ? { ...LOAD, ignoreEncryption: true } : { ...LOAD, throwOnInvalidObject: true });
  const trailer = doc.context.trailerInfo;
  const ids = trailer.ID instanceof PDFArray ? trailer.ID.asArray().map((s) => hex(bytesOf(s))) : [];
  const info = trailer.Info === undefined ? undefined : doc.context.lookup(trailer.Info, PDFDict);
  const fields: Record<string, string> | undefined =
    info === undefined ? undefined : Object.fromEntries(info.entries().map(([k, v]) => [k.asString(), hex(bytesOf(v))]));
  return { root: String(trailer.Root), ids, info: fields };
}

describe('an uncompressed cross-reference stream: /ID and a direct /Info stay as the file wrote them', () => {
  for (const algorithm of ['RC4-128', 'AES-256'] as const) {
    for (const variant of VARIANTS) {
      it(`${algorithm}, ${variant}`, async () => {
        const source = await makeUncompressedXRefPdf(algorithm, variant);
        const expected = await readTrailer(source, true);
        // Fixture check: the file is an encrypted PDF whose raw pass reads two /ID strings.
        expect(expected.ids).toHaveLength(2);

        const result = await unlockPdf(source, OPEN_PASSWORD);
        expect(result.ok, JSON.stringify(result)).toBe(true);
        if (!result.ok) return;
        const unlocked = await readTrailer(result.bytes, false);
        expect(unlocked).toEqual({ ...expected, info: variant === 'id-literal' ? undefined : expected.info });
        expect(unlocked.root).toBe(expected.root);
        expect(includesBytes(result.bytes, '/Foo')).toBe(false);
        expect((await PDFDocument.load(result.bytes, LOAD)).getPageCount()).toBe(1);
      });
    }
  }
});
