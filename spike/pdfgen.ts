// Hand-written PDF generator for the spike: sample text only, plus embedded noise images to reach a size.
// It writes the bytes straight into one buffer (no pdf-lib), so generating a 50 MB file costs about 50 MB.

export interface PdfSpec {
  pages: number;
  /** Total size of the embedded images in bytes (0 = no image). Noise does not compress, so this is about the file size. */
  imageBytes: number;
  /** How many images the bytes are split over (one per page, round robin). */
  images?: number;
  title?: string;
}

type Part = Uint8Array | { random: number };

const enc = new TextEncoder();
const lengthOf = (p: Part): number => (p instanceof Uint8Array ? p.length : p.random);
const IMAGE_WIDTH = 1024;

function pageContent(page: number, pages: number, image: number | null): string {
  const lines: string[] = ['BT /F1 11 Tf 14 TL 56 790 Td', `(Sample document - page ${page} of ${pages}) Tj`];
  for (let i = 1; i <= 38; i++) {
    lines.push(`T* (Line ${i}: the quick brown fox jumps over the lazy dog. Sample text only, page ${page}.) Tj`);
  }
  lines.push('ET');
  if (image !== null) lines.push(`q 180 0 0 180 380 60 cm /Im${image} Do Q`);
  return lines.join('\n') + '\n';
}

/** Builds a classic-xref PDF 1.4 with `spec.pages` A4 pages. */
export function generatePdf(spec: PdfSpec): Uint8Array {
  const pages = Math.max(1, Math.floor(spec.pages));
  const imageCount = spec.imageBytes > 0 ? Math.max(1, Math.min(spec.images ?? 1, pages)) : 0;
  const firstImage = 5;
  const firstPage = firstImage + imageCount;
  const objectCount = firstPage - 1 + pages * 2;

  const objects: Part[][] = new Array<Part[]>(objectCount);
  const obj = (n: number, ...body: Part[]): void => {
    objects[n - 1] = [enc.encode(`${n} 0 obj\n`), ...body, enc.encode('endobj\n')];
  };
  const text = (s: string): Uint8Array => enc.encode(s);

  const kids: string[] = [];
  for (let p = 0; p < pages; p++) kids.push(`${firstPage + p * 2} 0 R`);
  obj(1, text('<< /Type /Catalog /Pages 2 0 R >>\n'));
  obj(2, text(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>\n`));
  obj(3, text('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\n'));
  obj(4, text(`<< /Title (${spec.title ?? 'Spike sample'}) /Producer (spike generator) >>\n`));

  const perImage = imageCount > 0 ? Math.ceil(spec.imageBytes / imageCount) : 0;
  const rows = Math.max(1, Math.ceil(perImage / IMAGE_WIDTH));
  const imageLength = rows * IMAGE_WIDTH;
  for (let i = 0; i < imageCount; i++) {
    obj(
      firstImage + i,
      text(
        `<< /Type /XObject /Subtype /Image /Width ${IMAGE_WIDTH} /Height ${rows} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${imageLength} >>\nstream\n`,
      ),
      { random: imageLength },
      text('\nendstream\n'),
    );
  }

  for (let p = 0; p < pages; p++) {
    const pageNo = firstPage + p * 2;
    const image = imageCount > 0 ? p % imageCount : null;
    const content = text(pageContent(p + 1, pages, image));
    const xobjects = image !== null ? ` /XObject << /Im${image} ${firstImage + image} 0 R >>` : '';
    obj(
      pageNo,
      text(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >>${xobjects} >> /Contents ${pageNo + 1} 0 R >>\n`,
      ),
    );
    obj(pageNo + 1, text(`<< /Length ${content.length} >>\nstream\n`), content, text('endstream\n'));
  }

  // Pass 1: offsets. Pass 2: write.
  const header = text('%PDF-1.4\n%âãÏÓ\n');
  const offsets: number[] = [];
  let position = header.length;
  for (const parts of objects) {
    offsets.push(position);
    for (const part of parts) position += lengthOf(part);
  }
  let xref = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) xref += `${String(o).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${position}\n%%EOF\n`;
  const tail = text(xref);

  const out = new Uint8Array(position + tail.length);
  out.set(header, 0);
  let at = header.length;
  for (const parts of objects) {
    for (const part of parts) {
      if (part instanceof Uint8Array) {
        out.set(part, at);
        at += part.length;
      } else {
        fillRandom(out.subarray(at, at + part.random));
        at += part.random;
      }
    }
  }
  out.set(tail, at);
  return out;
}

function fillRandom(view: Uint8Array): void {
  // getRandomValues takes at most 65536 bytes per call.
  for (let i = 0; i < view.length; i += 65536) {
    crypto.getRandomValues(view.subarray(i, Math.min(view.length, i + 65536)) as Uint8Array<ArrayBuffer>);
  }
}
