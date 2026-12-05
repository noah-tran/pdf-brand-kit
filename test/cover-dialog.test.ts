// The stamp dialog's cover decision (task 9.4, APP-FLOW Flow 7 and 10, D29): the "Adds a cover page" line, the
// preview pager offset and the note for a source whose owner forbids inserting pages. Pure; no Obsidian.
import { describe, expect, it } from 'vitest';
import {
  COVER_ADDED_TEXT,
  COVER_DENIED_NOTE,
  DEFAULT_KIT,
  applyNoteOverrides,
  coverState,
  previewPageForInputPage,
} from '../src/core';
import type { EncryptionInfo, PdfPermissions } from '../src/core';

const ALL: PdfPermissions = { print: 'high', modify: true, copy: true, annotate: true, fillForms: true, accessibility: true, assemble: true };

function info(perms: Partial<PdfPermissions> = {}): EncryptionInfo {
  const permissions = { ...ALL, ...perms };
  const restricted = Object.values(permissions).some((v) => v === false);
  return { supported: true, needsPassword: true, permissions, restricted };
}

const withCover = { ...DEFAULT_KIT, cover: true };

describe('coverState: the dialog line and the pager offset', () => {
  it('has the exact wording of the plan', () => {
    expect(COVER_ADDED_TEXT).toBe('Adds a cover page');
  });

  it('says nothing and offsets nothing when the kit has no cover', () => {
    const s = coverState(null, DEFAULT_KIT);
    expect(s).toMatchObject({ coverPages: 0, line: null, note: null });
  });

  it('adds the line and one page for a kit with a cover', () => {
    const s = coverState(null, withCover);
    expect(s).toMatchObject({ coverPages: 1, line: 'Adds a cover page', note: null });
    expect(s.kit.cover).toBe(true);
  });

  it('adds the line for a protected source that allows inserting pages', () => {
    const s = coverState(info({ print: 'none', copy: false }), withCover);
    expect(s).toMatchObject({ coverPages: 1, line: 'Adds a cover page', note: null });
  });

  it('D29: a source that denies assemble gets no cover claim, no offset, and the note', () => {
    const s = coverState(info({ assemble: false }), withCover);
    expect(s.line).toBeNull();
    expect(s.coverPages).toBe(0);
    expect(s.kit.cover).toBe(false);
    expect(s.note).toBe(COVER_DENIED_NOTE);
    expect(s.note).toBe("This PDF's owner does not allow inserting pages, so the cover is left out.");
  });

  it('D29: no note when the kit wants no cover, even if assemble is denied', () => {
    const s = coverState(info({ assemble: false }), DEFAULT_KIT);
    expect(s).toMatchObject({ coverPages: 0, line: null, note: null });
  });

  it('keeps the other D29 limits apart: shrink off without annotate does not touch the cover', () => {
    const s = coverState(info({ annotate: false }), { ...withCover, 'shrink-content': true });
    expect(s.coverPages).toBe(1);
    expect(s.kit['shrink-content']).toBe(false);
  });

  it('does not change the kit it was given', () => {
    const before = { ...withCover };
    coverState(info({ assemble: false }), before);
    expect(before).toEqual(withCover);
  });
});

describe('the cover decision follows the note overrides', () => {
  it('brand-cover: true adds the cover to a kit without one', () => {
    const { kit } = applyNoteOverrides(DEFAULT_KIT, { 'brand-cover': true });
    expect(coverState(null, kit)).toMatchObject({ coverPages: 1, line: COVER_ADDED_TEXT });
  });

  it('brand-cover: false removes the cover of a kit that has one', () => {
    const { kit } = applyNoteOverrides(withCover, { 'brand-cover': false });
    expect(coverState(null, kit)).toMatchObject({ coverPages: 0, line: null });
  });

  it('brand-cover: true on a protected source that denies assemble still gets no cover', () => {
    const { kit } = applyNoteOverrides(DEFAULT_KIT, { 'brand-cover': true });
    const s = coverState(info({ assemble: false }), kit);
    expect(s).toMatchObject({ coverPages: 0, line: null, note: COVER_DENIED_NOTE });
  });
});

describe('the preview lines up with the pager', () => {
  // The pager shows the stamped copy; a warning page number is the PDF's own.
  it('shifts a warning page by the cover count', () => {
    const { coverPages } = coverState(null, withCover);
    expect(previewPageForInputPage(3, coverPages, 11)).toBe(4);
  });

  it('does not shift without a cover, and not for a denied cover', () => {
    expect(previewPageForInputPage(3, coverState(null, DEFAULT_KIT).coverPages, 10)).toBe(3);
    expect(previewPageForInputPage(3, coverState(info({ assemble: false }), withCover).coverPages, 10)).toBe(3);
  });

  it('stays inside the preview for the last page', () => {
    expect(previewPageForInputPage(10, coverState(null, withCover).coverPages, 11)).toBe(11);
  });
});
