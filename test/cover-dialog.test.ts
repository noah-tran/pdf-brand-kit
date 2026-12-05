// The stamp dialog's cover decision (task 9.4, APP-FLOW Flow 7 and 10, D29): the "Adds a cover page" line, the
// preview pager offset and the note for a source whose owner forbids inserting pages. Pure; no Obsidian.
import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  COVER_ADDED_TEXT,
  COVER_DENIED_NOTE,
  DEFAULT_KIT,
  applyNoteOverrides,
  coverPageCount,
  coverState,
  previewPageForInputPage,
  stampPdf,
} from '../src/core';
import type { EncryptionInfo, PdfPermissions } from '../src/core';

const ALL: PdfPermissions = { print: 'high', modify: true, copy: true, annotate: true, fillForms: true, accessibility: true, assemble: true };

function info(perms: Partial<PdfPermissions> = {}): EncryptionInfo {
  const permissions = { ...ALL, ...perms };
  const restricted = Object.values(permissions).some((v) => v === false);
  return { supported: true, needsPassword: true, permissions, restricted };
}

const withCover = { ...DEFAULT_KIT, cover: true };
const PAGES = 10; // the PDF's own page count

describe('coverState: the dialog line and the pager offset', () => {
  it('has the exact wording of the plan', () => {
    expect(COVER_ADDED_TEXT).toBe('Adds a cover page');
  });

  it('says nothing and offsets nothing when the kit has no cover', () => {
    const s = coverState(null, DEFAULT_KIT, PAGES);
    expect(s).toMatchObject({ coverPages: 0, line: null, note: null });
  });

  it('adds the line and one page for a kit with a cover', () => {
    const s = coverState(null, withCover, PAGES);
    expect(s).toMatchObject({ coverPages: 1, line: 'Adds a cover page', note: null });
    expect(s.kit.cover).toBe(true);
  });

  it('adds the line for a protected source that allows inserting pages', () => {
    const s = coverState(info({ print: 'none', copy: false }), withCover, PAGES);
    expect(s).toMatchObject({ coverPages: 1, line: 'Adds a cover page', note: null });
  });

  it('D29: a source that denies assemble gets no cover claim, no offset, and the note', () => {
    const s = coverState(info({ assemble: false }), withCover, PAGES);
    expect(s.line).toBeNull();
    expect(s.coverPages).toBe(0);
    expect(s.kit.cover).toBe(false);
    expect(s.note).toBe(COVER_DENIED_NOTE);
    expect(s.note).toBe("This PDF's owner does not allow inserting pages, so the cover is left out.");
  });

  it('D29: no note when the kit wants no cover, even if assemble is denied', () => {
    const s = coverState(info({ assemble: false }), DEFAULT_KIT, PAGES);
    expect(s).toMatchObject({ coverPages: 0, line: null, note: null });
  });

  it('keeps the other D29 limits apart: shrink off without annotate does not touch the cover', () => {
    const s = coverState(info({ annotate: false }), { ...withCover, 'shrink-content': true }, PAGES);
    expect(s.coverPages).toBe(1);
    expect(s.kit['shrink-content']).toBe(false);
  });

  it('does not change the kit it was given', () => {
    const before = { ...withCover };
    coverState(info({ assemble: false }), before, PAGES);
    expect(before).toEqual(withCover);
  });
});

describe('the cover decision follows the note overrides', () => {
  it('brand-cover: true adds the cover to a kit without one', () => {
    const { kit } = applyNoteOverrides(DEFAULT_KIT, { 'brand-cover': true });
    expect(coverState(null, kit, PAGES)).toMatchObject({ coverPages: 1, line: COVER_ADDED_TEXT });
  });

  it('brand-cover: false removes the cover of a kit that has one', () => {
    const { kit } = applyNoteOverrides(withCover, { 'brand-cover': false });
    expect(coverState(null, kit, PAGES)).toMatchObject({ coverPages: 0, line: null });
  });

  it('brand-cover: true on a protected source that denies assemble still gets no cover', () => {
    const { kit } = applyNoteOverrides(DEFAULT_KIT, { 'brand-cover': true });
    const s = coverState(info({ assemble: false }), kit, PAGES);
    expect(s).toMatchObject({ coverPages: 0, line: null, note: COVER_DENIED_NOTE });
  });
});

describe('the preview lines up with the pager', () => {
  // The pager shows the stamped copy; a warning page number is the PDF's own.
  it('shifts a warning page by the cover count', () => {
    const { coverPages } = coverState(null, withCover, PAGES);
    expect(previewPageForInputPage(3, coverPages, 11)).toBe(4);
  });

  it('does not shift without a cover, and not for a denied cover', () => {
    expect(previewPageForInputPage(3, coverState(null, DEFAULT_KIT, PAGES).coverPages, 10)).toBe(3);
    expect(previewPageForInputPage(3, coverState(info({ assemble: false }), withCover, PAGES).coverPages, 10)).toBe(3);
  });

  it('stays inside the preview for the last page', () => {
    expect(previewPageForInputPage(10, coverState(null, withCover, PAGES).coverPages, 11)).toBe(11);
  });
});

describe('a PDF without pages gets no cover (one rule for the dialog and the stamp)', () => {
  const stampCtx = { title: 'Sample Title', date: '2026-12-05', file: 'sample', properties: {} };

  it('coverPageCount: a cover needs a kit with one and a page to take its size from', () => {
    expect(coverPageCount(withCover, 0)).toBe(0);
    expect(coverPageCount(withCover, 1)).toBe(1);
    expect(coverPageCount(DEFAULT_KIT, 5)).toBe(0);
  });

  it('coverState: no line and no offset for a 0-page PDF that is not encrypted', () => {
    const s = coverState(null, withCover, 0);
    expect(s).toMatchObject({ coverPages: 0, line: null });
  });

  it('coverState: no line and no offset for a 0-page protected PDF that allows inserting pages', () => {
    const s = coverState(info({ copy: false }), withCover, 0);
    expect(s).toMatchObject({ coverPages: 0, line: null, note: null });
  });

  it('the dialog and stampPdf agree: a 1-page PDF gets one page more, a 0-page PDF none', async () => {
    for (const pages of [0, 1]) {
      const doc = await PDFDocument.create();
      for (let i = 0; i < pages; i++) doc.addPage([595, 842]);
      const input = await doc.save({ addDefaultPage: false });
      const { bytes } = await stampPdf(input, withCover, {}, stampCtx);
      const out = await PDFDocument.load(bytes);
      expect(out.getPageCount()).toBe(pages + coverState(null, withCover, pages).coverPages);
    }
  });
});
