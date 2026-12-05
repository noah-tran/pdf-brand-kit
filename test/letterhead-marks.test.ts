// What a letterhead template may carry into the stamped page (task 9.1, gate round 1): its marked
// content (structure tags, unclosed or stray sequences) and its graphics state (open q, extra Q).
// The page's own tagged content must resolve as before, and the letterhead stays one Artifact.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDict, PDFDocument, PDFName, PDFString, decodePDFRawStream } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, stampPdf, type Kit, type StampAssets } from '../src/core';
import { sanitizeTemplateContent } from '../src/core/template-content';
import { analyze, scanContent } from './helpers/content';
import { makePdf } from './helpers/fixtures';
import { formXObjects } from './helpers/letterhead-fixtures';
import { extractMarkedContent, makeRawTemplate, splitByArtifact, type MarkedEvent } from './helpers/marked-content';
import { extractText } from './helpers/pdfjs';

const chromium = new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/chromium-outline.pdf', import.meta.url))));
const ctx = { title: 'Sample Title', date: '2026-12-05', file: 'sample', properties: {} };
const kitWith = (patch: Partial<Kit> = {}): Kit => ({ ...DEFAULT_KIT, letterhead: 'assets/letterhead.pdf', ...patch });
const stamp = (input: Uint8Array, template: Uint8Array, patch: Partial<Kit> = {}, extra: StampAssets = {}) =>
  stampPdf(input, kitWith(patch), { letterhead: template, ...extra }, ctx);
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);
const ids = (events: MarkedEvent[]) => events.filter((e) => e.type === 'beginProps').map((e) => e.id);

/** The content of the one form in the output, as the library stores it (q … Q around the template's own content). */
async function formContent(bytes: Uint8Array): Promise<string> {
  const forms = await formXObjects(bytes);
  expect(forms).toHaveLength(1);
  return latin1(decodePDFRawStream(forms[0]!).decode());
}

describe('a tagged template (marked content with MCIDs)', () => {
  const tagged = () =>
    makeRawTemplate({
      content: (f) =>
        `/P <</MCID 0>> BDC BT ${f} 16 Tf 40 780 Td (LH-RAW-TOP) Tj ET EMC\n` +
        `/Span <</MCID 1>> BDC BT ${f} 12 Tf 40 40 Td (LH-RAW-BOTTOM) Tj ET EMC\n` +
        `/Figure <</MCID 2>> BDC 0 0 1 rg 20 20 60 6 re f EMC`,
    });

  it('gives the stamped page no duplicate marked-content ids, and its structure tree resolves as before', async () => {
    const before = await extractMarkedContent(chromium);
    expect(ids(before.events).length).toBeGreaterThan(2); // the fixture really is tagged
    const { bytes } = await stamp(chromium, await tagged());
    const after = await extractMarkedContent(bytes);
    const found = ids(after.events);
    expect(new Set(found).size, `ids: ${found.join(' ')}`).toBe(found.length);
    expect(found).toEqual(ids(before.events));
    expect(after.structTree).toEqual(before.structTree);
  });

  it('draws the letterhead as an Artifact only: no tag of the template is left inside it', async () => {
    const { bytes } = await stamp(chromium, await tagged());
    const content = scanContent(await formContent(bytes));
    expect(content.some((o) => o.op === 'BDC' || o.op === 'BMC' || o.op === 'EMC')).toBe(false);
    const { inside, outside } = splitByArtifact((await extractMarkedContent(bytes)).events);
    expect(inside).toEqual(expect.arrayContaining(['LH-RAW-TOP', 'LH-RAW-BOTTOM']));
    expect(outside.some((s) => s.startsWith('LH-'))).toBe(false);
    expect(outside).toEqual(splitByArtifact((await extractMarkedContent(chromium)).events).outside);
  });
});

describe('a template with an unclosed or a stray marked-content operator', () => {
  const cases: Record<string, string> = {
    'an unclosed BDC': '/P <</MCID 0>> BDC BT F 16 Tf 40 780 Td (LH-RAW-TOP) Tj ET',
    'an unclosed BMC': '/Span BMC BT F 16 Tf 40 780 Td (LH-RAW-TOP) Tj ET',
    'an EMC without an opener': 'EMC BT F 16 Tf 40 780 Td (LH-RAW-TOP) Tj ET EMC EMC',
  };
  for (const [name, content] of Object.entries(cases)) {
    it(`${name}: the page text stays outside every Artifact`, async () => {
      const template = await makeRawTemplate({ content: (f) => content.replace('F ', `${f} `) });
      const { bytes } = await stamp(chromium, template);
      const original = splitByArtifact((await extractMarkedContent(chromium)).events);
      expect(original.outside.length).toBeGreaterThan(0);
      const { inside, outside } = splitByArtifact((await extractMarkedContent(bytes)).events);
      expect(outside).toEqual(original.outside);
      expect(inside).toContain('LH-RAW-TOP');
      // The same, in the content: our artifact opens and closes around the form, nothing else.
      expect(analyze(scanContent(await formContent(bytes))).endMarked).toBe(0);
    });
  }
});

describe('a template with optional content', () => {
  it('keeps /OC … BDC … EMC and drops the tags around it', async () => {
    const template = await makeRawTemplate({
      setup: (doc, page) => {
        const layer = doc.context.register(doc.context.obj({ Type: 'OCG', Name: PDFString.of('Sample layer') }));
        page.node.normalizedEntries().Resources.set(PDFName.of('Properties'), doc.context.obj({ MC0: layer }));
      },
      content: (f) =>
        `/P <</MCID 0>> BDC BT ${f} 16 Tf 40 780 Td (LH-RAW-TOP) Tj ET EMC\n` +
        `/OC /MC0 BDC BT ${f} 12 Tf 40 40 Td (LH-RAW-BOTTOM) Tj ET EMC`,
    });
    const { bytes } = await stamp(chromium, template);
    const ops = scanContent(await formContent(bytes)).filter((o) => ['BDC', 'BMC', 'EMC'].includes(o.op));
    expect(ops).toEqual([
      { op: 'BDC', operands: ['/OC', '/MC0'] },
      { op: 'EMC', operands: [] },
    ]);
    // The property list the sequence names travels with the form's resources.
    const [form] = await formXObjects(bytes);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const resources = doc.context.lookup(form!.dict.get(PDFName.of('Resources')), PDFDict);
    expect(resources.lookup(PDFName.of('Properties'), PDFDict).has(PDFName.of('MC0'))).toBe(true);
    const text = (await extractText(bytes))[0]!.text;
    expect(text).toContain('LH-RAW-TOP');
    expect(text).toContain('LH-RAW-BOTTOM');
  });

  it('closes an optional-content sequence the template left open', () => {
    const out = latin1(sanitizeTemplateContent(new TextEncoder().encode('/OC /MC0 BDC BT ET')));
    expect(scanContent(out).map((o) => o.op)).toEqual(['BDC', 'BT', 'ET', 'EMC']);
  });
});

describe('tokens that look like operators are not corrupted', () => {
  const IMAGE_DATA = 'EMC Q BDC EM'; // 4 x 3 gray pixels, 12 bytes
  const TRICKY =
    (f: string) =>
      `/P <</MCID 0>> BDC\n` +
      `BT ${f} 16 Tf 40 780 Td (LH-RAW-TOP \\) EMC \\( BDC) Tj ET\n` +
      `% EMC BDC q Q in a comment\n` +
      `EMC\n` +
      `/Span <</ActualText (EMC) /MCID 1>> BDC BT ${f} 12 Tf 40 40 Td <454D43> Tj [(a) -20 (EMC)] TJ ET EMC\n` +
      `q 40 0 0 30 100 100 cm BI /W 4 /H 3 /CS /G /BPC 8 ID ${IMAGE_DATA}\nEI Q\n`;

  it('keeps every other operator and operand exactly, and drops only the marked-content operators', async () => {
    const template = await makeRawTemplate({ content: TRICKY });
    const original = await (async () => {
      const doc = await PDFDocument.load(template, { updateMetadata: false });
      const contents = doc.getPages()[0]!.node.Contents()!;
      return latin1(decodePDFRawStream(contents as never).decode());
    })();
    const { bytes } = await stamp(chromium, template);
    const form = await formContent(bytes);
    const asPairs = (text: string) => scanContent(text).map((o) => [o.op, o.operands]);
    const expected = asPairs(original).filter(([op]) => !['BDC', 'BMC', 'EMC'].includes(op as string));
    // The library wraps the template's content in q … Q (once or twice); nothing else is added or lost.
    const pairs = asPairs(form);
    const wrap = (pairs.length - expected.length) / 2;
    expect(Number.isInteger(wrap) && wrap >= 1).toBe(true);
    expect(pairs).toEqual([...Array.from({ length: wrap }, () => ['q', []]), ...expected, ...Array.from({ length: wrap }, () => ['Q', []])]);
    // Byte for byte: the strings, the comment and the inline image data are untouched.
    expect(form).toContain('(LH-RAW-TOP \\) EMC \\( BDC)');
    expect(form).toContain('% EMC BDC q Q in a comment');
    expect(form).toContain(`ID ${IMAGE_DATA}\nEI`);
    expect(form).toContain('<454D43>');
    const text = (await extractText(bytes))[0]!.text;
    expect(text).toContain('LH-RAW-TOP');
    expect(text).toContain('EMC');
  });

  it('does not take an EI inside image data for the end of the image', () => {
    const src = 'q BI /W 2 /H 2 /CS /G /BPC 8 ID a EI b\nEI Q\n/P BMC EMC';
    const out = latin1(sanitizeTemplateContent(new TextEncoder().encode(src)));
    expect(out).toContain('ID a EI b\nEI Q');
    expect(out).not.toContain('BMC');
  });
});

describe('a template that leaves graphics state open or pops too much', () => {
  const LEAKY = (f: string) =>
    `Q Q Q\nq 0.5 0 0 0.5 50 50 cm BT ${f} 16 Tf 40 780 Td (LH-RAW-TOP) Tj ET\n` +
    `q 2 0 0 2 0 0 cm BT ${f} 12 Tf 40 40 Td (LH-RAW-BOTTOM) Tj ET`;

  it('balances q and Q inside the form', async () => {
    const { bytes } = await stamp(chromium, await makeRawTemplate({ content: LEAKY }));
    const a = analyze(scanContent(await formContent(bytes)));
    expect([a.minQ, a.endQ]).toEqual([0, 0]);
  });

  for (const layer of ['under', 'over'] as const) {
    it(`${layer}: the page body, header and footer are where they are without a letterhead`, async () => {
      const input = await makePdf([{ size: [595.28, 841.89] }, { size: [595.28, 841.89] }]);
      const patch: Partial<Kit> = {
        'letterhead-layer': layer,
        'header-left': 'HEADER-TEXT',
        'footer-center': 'Page {page} of {pages}',
        watermark: true,
        'watermark-text': 'MARK-TEXT',
        'shrink-content': true,
      };
      const template = await makeRawTemplate({ content: LEAKY });
      const withLetterhead = await extractText((await stamp(input, template, patch)).bytes);
      const without = await extractText((await stampPdf(input, { ...DEFAULT_KIT, ...patch }, {}, ctx)).bytes);
      const own = (page: (typeof without)[number]) => page.items.filter((t) => !t.str.startsWith('LH-'));
      withLetterhead.forEach((page, i) => {
        expect(own(page).length).toBeGreaterThan(2);
        expect(own(page)).toEqual(own(without[i]!));
      });
    });
  }
});
