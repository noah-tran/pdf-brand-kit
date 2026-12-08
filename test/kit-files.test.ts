// Missing or unusable kit files, the core part (task 12.13, TRD §6.10, APP-FLOW Flow 13): the kit files message,
// the problems the stamp reports for a file it cannot use (`not-decodable`), and the texts that must not change.
import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  KitFileError,
  kitFileProblemsFromWarnings,
  kitFilesMessage,
  stampPdf,
} from '../src/core';
import type { Kit, KitFileKey, KitFileProblem, KitFileReason, StampAssets, StampContext, StampWarning } from '../src/core';
import { A4, makeEncryptedPdf, makePdf } from './helpers/fixtures';
import { makeTemplate } from './helpers/letterhead-fixtures';
import { makePng } from './helpers/png';

const ctx: StampContext = { title: 'Sample Title', date: '2026-12-08', file: 'sample', properties: {} };
const HEAD = 'Some files this kit uses are missing or cannot be used, so nothing can be stamped yet:';
const TAIL = 'If the vault is still syncing, wait and press Retry. Otherwise, press Edit kit… to fix the kit.';

const problem = (key: KitFileKey, path: string, reason: KitFileReason, detail?: string): KitFileProblem =>
  detail === undefined ? { key, path, reason } : { key, path, reason, detail };

const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });
const input = () => makePdf([{ size: A4 }, { size: A4 }]);

describe('kitFilesMessage: the text of APP-FLOW §2.7, word for word', () => {
  it('has no lines when there is no problem', () => {
    expect(kitFilesMessage([])).toEqual([]);
  });

  it('the first line, one line per file, and the last line', () => {
    expect(kitFilesMessage([problem('logo', 'assets/logo.png', 'missing')])).toEqual([
      HEAD,
      'Logo: assets/logo.png (not in the vault on this device)',
      TAIL,
    ]);
  });

  it.each<[KitFileKey, string, KitFileReason, string]>([
    ['logo', 'assets/logo.png', 'wrong-type', 'Logo: assets/logo.png (not a PNG or JPG file)'],
    ['logo', 'assets/logo.png', 'missing', 'Logo: assets/logo.png (not in the vault on this device)'],
    ['logo', 'assets/logo.png', 'unreadable', 'Logo: assets/logo.png (it could not be read)'],
    ['logo', 'assets/logo.png', 'empty', 'Logo: assets/logo.png (the file is empty)'],
    ['logo', 'assets/logo.png', 'not-decodable', 'Logo: assets/logo.png (it could not be read as a PNG or JPG file)'],
    ['watermark-image', 'assets/mark.jpg', 'wrong-type', 'Watermark image: assets/mark.jpg (not a PNG or JPG file)'],
    ['watermark-image', 'assets/mark.jpg', 'missing', 'Watermark image: assets/mark.jpg (not in the vault on this device)'],
    ['watermark-image', 'assets/mark.jpg', 'unreadable', 'Watermark image: assets/mark.jpg (it could not be read)'],
    ['watermark-image', 'assets/mark.jpg', 'empty', 'Watermark image: assets/mark.jpg (the file is empty)'],
    ['watermark-image', 'assets/mark.jpg', 'not-decodable', 'Watermark image: assets/mark.jpg (it could not be read as a PNG or JPG file)'],
    ['letterhead', 'assets/letterhead.pdf', 'wrong-type', 'Letterhead: assets/letterhead.pdf (not a PDF file)'],
    ['letterhead', 'assets/letterhead.pdf', 'missing', 'Letterhead: assets/letterhead.pdf (not in the vault on this device)'],
    ['letterhead', 'assets/letterhead.pdf', 'unreadable', 'Letterhead: assets/letterhead.pdf (it could not be read)'],
    ['letterhead', 'assets/letterhead.pdf', 'empty', 'Letterhead: assets/letterhead.pdf (the file is empty)'],
    ['letterhead-first', 'assets/first.pdf', 'wrong-type', 'First-page letterhead: assets/first.pdf (not a PDF file)'],
    ['letterhead-first', 'assets/first.pdf', 'missing', 'First-page letterhead: assets/first.pdf (not in the vault on this device)'],
    ['letterhead-first', 'assets/first.pdf', 'unreadable', 'First-page letterhead: assets/first.pdf (it could not be read)'],
    ['letterhead-first', 'assets/first.pdf', 'empty', 'First-page letterhead: assets/first.pdf (the file is empty)'],
  ])('%s, %s, %s', (key, path, reason, line) => {
    expect(kitFilesMessage([problem(key, path, reason)])[1]).toBe(line);
  });

  it('a template that cannot be used gives the reason of §2.6; without one, "it could not be read as a PDF"', () => {
    for (const detail of ['it is password-protected', 'its first page is empty', 'it has no pages', 'it could not be read as a PDF']) {
      expect(kitFilesMessage([problem('letterhead', 'assets/letterhead.pdf', 'not-decodable', detail)])[1]).toBe(
        `Letterhead: assets/letterhead.pdf (${detail})`,
      );
    }
    expect(kitFilesMessage([problem('letterhead-first', 'assets/first.pdf', 'not-decodable')])[1]).toBe(
      'First-page letterhead: assets/first.pdf (it could not be read as a PDF)',
    );
  });

  it('lists the files in kit order, whatever the order they were found in', () => {
    const lines = kitFilesMessage([
      problem('letterhead-first', 'assets/first.pdf', 'missing'),
      problem('watermark-image', 'assets/mark.png', 'empty'),
      problem('letterhead', 'assets/letterhead.pdf', 'unreadable'),
      problem('logo', 'assets/logo.png', 'wrong-type'),
    ]);
    expect(lines).toEqual([
      HEAD,
      'Logo: assets/logo.png (not a PNG or JPG file)',
      'Watermark image: assets/mark.png (the file is empty)',
      'Letterhead: assets/letterhead.pdf (it could not be read)',
      'First-page letterhead: assets/first.pdf (not in the vault on this device)',
      TAIL,
    ]);
  });

  it('lists a file once', () => {
    const lines = kitFilesMessage([problem('logo', 'assets/logo.png', 'missing'), problem('logo', 'assets/logo.png', 'not-decodable')]);
    expect(lines).toHaveLength(3);
  });
});

describe('not-decodable: the logo, as a typed error', () => {
  const broken = makePng(40, 20).slice(0, 30); // the PNG signature and a cut-off header
  const logoKit = kitWith({ logo: 'assets/logo.png', 'logo-position': 'header-left' });

  it('stampPdf throws a KitFileError that names the file', async () => {
    const error = await stampPdf(await input(), logoKit, { logo: broken, logoType: 'png' }, ctx).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KitFileError);
    expect(error).toBeInstanceOf(Error);
    expect((error as KitFileError).file).toEqual({ key: 'logo', path: 'assets/logo.png', reason: 'not-decodable' });
  });

  it('the message is the text of 0.2.1', async () => {
    const error = (await stampPdf(await input(), logoKit, { logo: broken, logoType: 'png' }, ctx).catch((e: unknown) => e)) as KitFileError;
    expect(error.message.startsWith('The logo could not be read as a PNG or JPG image: ')).toBe(true);
    expect(error.name).toBe('KitFileError');
    expect(error.cause).toBeDefined();
  });

  it('bytes that are not an image at all are the same problem, as a JPG too', async () => {
    for (const logoType of ['png', 'jpg'] as const) {
      const error = await stampPdf(await input(), logoKit, { logo: new TextEncoder().encode('not an image'), logoType }, ctx).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(KitFileError);
    }
  });

  it('a logo that can be read does not throw, and an empty one is skipped as before', async () => {
    const good = await stampPdf(await input(), logoKit, { logo: makePng(40, 20), logoType: 'png' }, ctx);
    expect(kitFileProblemsFromWarnings(good.warnings)).toEqual([]);
    const empty = await stampPdf(await input(), logoKit, { logo: new Uint8Array(0), logoType: 'png' }, ctx);
    expect(empty.warnings.filter((w) => w.file !== undefined)).toEqual([]);
  });

  it('logo-position none leaves the logo alone, even when its bytes are broken', async () => {
    const stamped = await stampPdf(await input(), kitWith({ logo: 'assets/logo.png', 'logo-position': 'none' }), { logo: broken, logoType: 'png' }, ctx);
    expect(stamped.warnings.filter((w) => w.file !== undefined)).toEqual([]);
  });
});

describe('not-decodable: the watermark image, as the file field of its warning', () => {
  const wmKit = kitWith({ watermark: true, 'watermark-image': 'assets/watermark.png' });
  const broken = makePng(80, 40).slice(0, 30);

  it('the warning names the file; its text is the text of 0.2.1', async () => {
    const { warnings } = await stampPdf(await input(), wmKit, { watermarkImage: broken, watermarkImageType: 'png' }, ctx);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toEqual({
      code: 'watermark-image',
      message: 'The watermark image could not be read as a PNG or JPG file, so no watermark was drawn: assets/watermark.png',
      file: { key: 'watermark-image', path: 'assets/watermark.png', reason: 'not-decodable' },
    });
    expect(kitFileProblemsFromWarnings(warnings)).toEqual([{ key: 'watermark-image', path: 'assets/watermark.png', reason: 'not-decodable' }]);
  });

  it('a watermark image that can be read gives no problem', async () => {
    const { warnings } = await stampPdf(await input(), wmKit, { watermarkImage: makePng(80, 40), watermarkImageType: 'png' }, ctx);
    expect(kitFileProblemsFromWarnings(warnings)).toEqual([]);
  });

  it('a watermark that is off gives no problem for its file', async () => {
    const { warnings } = await stampPdf(await input(), { ...wmKit, watermark: false }, { watermarkImage: broken, watermarkImageType: 'png' }, ctx);
    expect(kitFileProblemsFromWarnings(warnings)).toEqual([]);
  });

  it('a cover that draws the watermark does not add a second problem', async () => {
    const { warnings } = await stampPdf(await input(), { ...wmKit, cover: true }, { watermarkImage: broken, watermarkImageType: 'png' }, ctx);
    expect(kitFileProblemsFromWarnings(warnings)).toHaveLength(1);
  });
});

describe('not-decodable: a letterhead template, as the file field of its warning', () => {
  const lhKit = kitWith({ letterhead: 'assets/letterhead.pdf' });
  const noPages = async () => (await PDFDocument.create({ updateMetadata: false })).save({ addDefaultPage: false });
  const cases: Array<[string, () => Promise<Uint8Array>, string]> = [
    ['password-protected', makeEncryptedPdf, 'it is password-protected'],
    ['empty first page', () => makeTemplate({ blank: true }), 'its first page is empty'],
    ['without pages', noPages, 'it has no pages'],
    ['not a PDF', async () => new TextEncoder().encode('plain text, not a PDF'), 'it could not be read as a PDF'],
  ];

  it.each(cases)('%s: the warning names the file and the reason, and its text is the one of 0.2.1', async (_name, make, reason) => {
    const { warnings } = await stampPdf(await input(), lhKit, { letterhead: await make() }, ctx);
    const own = warnings.filter((w) => w.code === 'letterhead');
    expect(own).toEqual([
      {
        code: 'letterhead',
        message: `The letterhead was skipped because ${reason}: assets/letterhead.pdf`,
        file: { key: 'letterhead', path: 'assets/letterhead.pdf', reason: 'not-decodable', detail: reason },
      },
    ]);
    expect(kitFilesMessage(kitFileProblemsFromWarnings(warnings))[1]).toBe(`Letterhead: assets/letterhead.pdf (${reason})`);
  });

  it('the first-page template is its own key', async () => {
    const kit = kitWith({ letterhead: 'assets/letterhead.pdf', 'letterhead-first': 'assets/first.pdf' });
    const { warnings } = await stampPdf(await input(), kit, { letterhead: await makeTemplate(), letterheadFirst: await makeEncryptedPdf() }, ctx);
    expect(kitFileProblemsFromWarnings(warnings)).toEqual([
      { key: 'letterhead-first', path: 'assets/first.pdf', reason: 'not-decodable', detail: 'it is password-protected' },
    ]);
    expect(warnings.find((w) => w.code === 'letterhead')?.message).toBe(
      'The first-page letterhead was skipped because it is password-protected: assets/first.pdf',
    );
  });

  it('a file used for both keys is one problem', async () => {
    const kit = kitWith({ letterhead: 'assets/letterhead.pdf', 'letterhead-first': 'assets/letterhead.pdf' });
    const bad = await makeEncryptedPdf();
    const { warnings } = await stampPdf(await input(), kit, { letterhead: bad, letterheadFirst: bad }, ctx);
    expect(kitFileProblemsFromWarnings(warnings)).toHaveLength(1);
  });

  it('a template that can be used gives no problem, and the letterhead-size warning is not one', async () => {
    const { warnings } = await stampPdf(await input(), lhKit, { letterhead: await makeTemplate({ size: [300, 600] }) }, ctx);
    expect(warnings.some((w) => w.code === 'letterhead-size')).toBe(true);
    expect(kitFileProblemsFromWarnings(warnings)).toEqual([]);
  });
});

describe('kitFileProblemsFromWarnings', () => {
  const w = (code: StampWarning['code'], file?: KitFileProblem): StampWarning => ({ code, message: 'text', ...(file ? { file } : {}) });

  it('takes only the warnings that name a kit file, in kit order, once per file', () => {
    const letterhead = problem('letterhead', 'assets/letterhead.pdf', 'not-decodable', 'it is password-protected');
    const watermark = problem('watermark-image', 'assets/mark.png', 'not-decodable');
    const found = kitFileProblemsFromWarnings([w('overlap'), w('letterhead', letterhead), w('annots'), w('watermark-image', watermark), w('letterhead', letterhead)]);
    expect(found).toEqual([watermark, letterhead]);
  });

  it('has no problem for other warnings', () => {
    expect(kitFileProblemsFromWarnings([])).toEqual([]);
    expect(kitFileProblemsFromWarnings([w('overlap'), w('band-fit'), w('letterhead-size')])).toEqual([]);
  });
});

describe('the core does not decide for the dialog: an unusable file is still skipped by the stamp itself', () => {
  it('a stamp with a bad watermark image and a bad template still returns bytes and warnings, as in 0.2.1', async () => {
    const kit = kitWith({ watermark: true, 'watermark-image': 'assets/watermark.png', letterhead: 'assets/letterhead.pdf' });
    const assets: StampAssets = {
      watermarkImage: makePng(80, 40).slice(0, 30),
      watermarkImageType: 'png',
      letterhead: await makeEncryptedPdf(),
    };
    const stamped = await stampPdf(await input(), kit, assets, ctx);
    expect(stamped.bytes.length).toBeGreaterThan(0);
    expect(stamped.warnings.map((x) => x.code).sort()).toEqual(['letterhead', 'watermark-image']);
    expect(kitFilesMessage(kitFileProblemsFromWarnings(stamped.warnings))).toEqual([
      HEAD,
      'Watermark image: assets/watermark.png (it could not be read as a PNG or JPG file)',
      'Letterhead: assets/letterhead.pdf (it is password-protected)',
      TAIL,
    ]);
  });
});
