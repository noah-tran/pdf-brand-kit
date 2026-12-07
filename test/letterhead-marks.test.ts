// What a letterhead template may carry into the stamped page (task 9.1, gate round 1): its marked
// content (structure tags, unclosed or stray sequences) and its graphics state (open q, extra Q).
// The page's own tagged content must resolve as before, and the letterhead stays one Artifact.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, inspectLetterhead, stampPdf, type Kit, type StampAssets } from '../src/core';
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
// Only sequences that have an MCID: the stamp mark (ADR-0010) is a property list without one.
const ids = (events: MarkedEvent[]) => events.filter((e) => e.type === 'beginProps' && e.id != null).map((e) => e.id);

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
    // The form holds the cleaned content as it is, with no wrapper; nothing else is added or lost.
    expect(asPairs(form)).toEqual(expected);
    // Byte for byte: the strings, the comment and the inline image data are untouched.
    expect(form).toContain('(LH-RAW-TOP \\) EMC \\( BDC)');
    expect(form).toContain('% EMC BDC q Q in a comment');
    expect(form).toContain(`ID ${IMAGE_DATA}\nEI`);
    expect(form).toContain('<454D43>');
    const text = (await extractText(bytes))[0]!.text;
    expect(text).toContain('LH-RAW-TOP');
    expect(text).toContain('EMC');
  });

});

// The inline image rules are pdf.js's own (findDefaultInlineStreamEnd), so the cleaner reads the
// content the way the reference viewer does.
describe('inline images', () => {
  /** Latin-1 text in, latin-1 text out (the content is bytes; the tests write some of them as \\xNN). */
  const clean = (text: string) =>
    String.fromCharCode(...sanitizeTemplateContent(Uint8Array.from(text, (c) => c.charCodeAt(0))));
  const HEAD = 'q BI /W 2 /H 2 /CS /G /BPC 8 ID';

  it('ends the image at an EI that has no whitespace before it (…ID abcdEI Q)', () => {
    const out = clean(`${HEAD} abcdEI Q\n/P BMC EMC`);
    // The image ends at that EI, so the marks after it are content and go; the image itself stays whole.
    expect(out).toContain(`${HEAD} abcdEI Q`);
    expect(out).not.toMatch(/BMC|EMC/);
  });

  it('does not end the image at an EI that is followed by bytes that are not text', () => {
    // The first EI is followed by a known command but also by non-text bytes: it is image data, and so is the mark.
    const out = clean(`${HEAD} ab EI Q \x80\x81 /P BMC EMC cd\nEI Q\n/P BMC EMC`);
    expect(out).toContain('ab EI Q \x80\x81 /P BMC EMC cd\nEI Q');
    expect(out.match(/BMC/g)).toHaveLength(1); // only the one inside the image data
  });

  it('does not end the image at an EI that is followed by an unknown command', () => {
    const out = clean(`${HEAD} a EI x EMC b\nEI Q\n/P BMC EMC`);
    expect(out).toContain('ID a EI x EMC b\nEI Q');
    expect(out.match(/EMC/g)).toHaveLength(1); // the one inside the image data
    expect(out).not.toContain('BMC');
  });

  it('falls back to the last EI followed by whitespace when none passes the checks', () => {
    const out = clean(`q BI /W 1 /H 1 /CS /G /BPC 8 ID \x01 EI \x80\x80\x80\x80\x80 Q /P BMC EMC`);
    expect(out).not.toContain('BMC');
    expect(out).toContain('ID \x01 EI');
  });

  it('lets a single NUL byte after an EI pass and stops at a run of them', () => {
    // One NUL passes: the image ends at the first EI, so the mark after it is content and goes.
    expect(clean(`${HEAD} ab\nEI \x00 Q\n/P BMC EMC\nEI Q`)).not.toContain('BMC');
    // A run of NULs is binary: the EI is not the end, so the marks stay inside the image data.
    expect(clean(`${HEAD} ab\nEI \x00\x00 Q\n/P BMC EMC\nEI Q`)).toContain('/P BMC EMC');
  });

  it('ends the image at an EI that is followed by a glued command (EI Qq, as the pdf.js lexer splits it)', () => {
    // `Qq` is not valid PDF, but pdf.js reads it as Q then q. The real EI must not be refused for it:
    // if it is, everything up to the EI of the next image is taken for image data, marks included.
    const out = clean(`${HEAD} ab\nEI Qq\n/P BMC EMC\nBI /W 1 /H 1 /CS /G /BPC 8 ID x\nEI Q\n`);
    expect(out).toContain(`${HEAD} ab\nEI Qq`);
    expect(out).not.toMatch(/BMC|EMC/); // the mark between the two images is content, and goes
    // A word that is not a known command, even with a known one inside it, is still not an end.
    const data = clean(`${HEAD} ab\nEI Xq /P BMC EMC\nEI Q\n`);
    expect(data).toContain('EI Xq /P BMC EMC\nEI Q');
  });

  describe('with an ASCII85 filter', () => {
    const A85 = 'q BI /W 2 /H 2 /CS /G /BPC 8 /F /A85 ID';
    // The data holds an EI that a default search would take for the end, with a mark behind it.
    const data = '87cURD EI Q /P BMC EMC ';

    it('ends the image at its ~> marker, not at an EI inside the data', () => {
      const out = clean(`${A85} ${data}~>\nEI Q\n/P BMC EMC`);
      expect(out).toContain(`${data}~>\nEI Q`); // the data is untouched, mark included
      expect(out.match(/BMC/g)).toHaveLength(1); // the mark after the image is content, and goes
    });

    it('reads /Filter, the long name, a filter list, and whitespace between ~ and >', () => {
      for (const head of [
        'q BI /W 2 /H 2 /CS /G /BPC 8 /Filter /ASCII85Decode ID',
        'q BI /W 2 /H 2 /CS /G /BPC 8 /F [/A85 /Fl] ID',
        'q BI /W 2 /H 2 /CS /G /BPC 8 /F /A#38#35 ID',
      ]) {
        expect(clean(`${head} ${data}~>\nEI Q`), head).toContain(`${data}~>`);
      }
      expect(clean(`${A85} ${data}~ \n>\nEI Q`)).toContain(`${data}~ \n>`);
      // pdf.js also ends at a ~ followed by whitespace and EI (here the default search would refuse that EI: x is no command).
      expect(clean(`${A85} abc ~ EI x /P BMC EMC
EI Q`)).not.toContain('BMC');
    });

    it('is the filter that does it: the same data without it ends at the first EI', () => {
      const out = clean(`q BI /W 2 /H 2 /CS /G /BPC 8 ID ${data}~>\nEI Q`);
      expect(out).not.toContain('/P BMC EMC');
      expect(clean(`q BI /W 2 /H 2 /CS /G /BPC 8 /F /Fl ID ${data}~>\nEI Q`)).not.toContain('/P BMC EMC');
    });

    it('falls back to the default search when there is no ~>', () => {
      const out = clean(`${A85} abc EI Q /P BMC EMC`);
      expect(out).toContain('abc EI Q');
      expect(out).not.toMatch(/BMC|EMC/);
    });

    it('does not carry the filter of one image over to the next', () => {
      const out = clean(`${A85} ${data}~>\nEI Q\nq BI /W 2 /H 2 /CS /G /BPC 8 ID ${data}~>\nEI Q`);
      expect(out.match(/BMC/g)).toHaveLength(1); // the first image's data keeps its mark, the second one's does not
    });
  });

  it('starts skipping only at BI … ID, never at a bare ID', () => {
    const out = clean('q ID EMC Q\n');
    expect(out).not.toContain('EMC');
    expect(out).toContain('q ID');
    expect(out).toContain('Q');
  });
});

describe('the optional-content tag', () => {
  const clean = (text: string) => latin1(sanitizeTemplateContent(new TextEncoder().encode(text)));

  it('is found behind a stray operand, and with name escapes', () => {
    expect(clean('0 /OC /oc1 BDC BT ET EMC')).toContain('0 /OC /oc1 BDC');
    expect(clean('/O#43 /MC0 BDC BT ET EMC')).toContain('/O#43 /MC0 BDC');
    expect(clean('/OC <</Type /OCG>> BDC BT ET EMC')).toContain('BDC');
  });

  it('does not keep a sequence that only has /OC somewhere in its operands', () => {
    const out = clean('/P /OC BDC BT ET EMC /P <</K /OC>> BDC BT ET EMC');
    expect(out).not.toContain('BDC');
    expect(out).not.toContain('EMC');
  });

  it('drops the stray operands of a dropped sequence with it', () => {
    expect(clean('0 /P <</MCID 0>> BDC BT ET EMC')).not.toMatch(/MCID|BDC|\/P/);
  });
});

describe('a template that is empty once it is cleaned', () => {
  const templates: Record<string, string> = {
    'only marked content': '/P <</MCID 0>> BDC EMC /Span BMC EMC',
    'only q and Q': 'q Q q q Q Q',
    'only a comment': '% nothing to see\n',
  };
  for (const [name, content] of Object.entries(templates)) {
    it(`${name}: reported as empty, and skipped when stamping`, async () => {
      const template = await makeRawTemplate({ content: () => content });
      expect(await inspectLetterhead(template)).toMatchObject({ pageCount: 1, error: 'empty' });
      const { warnings, bytes } = await stamp(chromium, template);
      expect(warnings.filter((w) => w.code === 'letterhead').map((w) => w.message)).toEqual([
        'The letterhead was skipped because its first page is empty: assets/letterhead.pdf',
      ]);
      expect(await formXObjects(bytes)).toHaveLength(0);
    });
  }
});

describe('the size of the output', () => {
  /** Streams without a filter that hold more than 1 KB, and the objects whose decoded content holds `needle`. */
  async function scan(bytes: Uint8Array, needle: string) {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    let bigPlain = 0;
    let holding = 0;
    for (const [, object] of doc.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFRawStream)) continue;
      if (!object.dict.has(PDFName.of('Filter')) && object.getContentsSize() > 1024) bigPlain++;
      if (latin1(decodePDFRawStream(object).decode()).includes(needle)) holding++;
    }
    return { bigPlain, holding };
  }

  const input = () => makePdf([{ size: [595.28, 841.89] }, { size: [595.28, 841.89] }]);
  const mark = (f: string) => `BT ${f} 12 Tf 40 40 Td (LH-RAW-TOP) Tj ET\n`;

  it('stays small for a template that holds a quarter of a million q Q pairs (the cleaned content is compressed)', async () => {
    const template = await makeRawTemplate({ content: (f) => 'q Q\n'.repeat(250_000) + mark(f) });
    const { bytes } = await stamp(await input(), template);
    expect(bytes.length).toBeLessThan(50_000);
    expect((await scan(bytes, 'LH-RAW-TOP')).bigPlain).toBe(0);
    expect((await extractText(bytes))[0]!.text).toContain('LH-RAW-TOP');
  });

  it('stays small for a template with a million unclosed q (the closing Q are added, and compressed)', async () => {
    const template = await makeRawTemplate({ content: (f) => 'q\n'.repeat(1_000_000) + mark(f) });
    const { bytes } = await stamp(await input(), template);
    expect(bytes.length).toBeLessThan(50_000);
    expect((await scan(bytes, 'LH-RAW-TOP')).bigPlain).toBe(0);
  });

  it('holds the template content once: no leftover copy next to the form', async () => {
    const template = await makeRawTemplate({ content: (f) => mark(f) });
    const { bytes } = await stamp(await input(), template);
    expect((await scan(bytes, 'LH-RAW-TOP')).holding).toBe(1);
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
