import { describe, expect, it } from 'vitest';
import { fillPlaceholders, preflight, resolveTitle } from '../src/core';
import { makeTitledPdf } from './helpers/fixtures';

const ctx = {
  title: 'My Note',
  date: '2026-12-04',
  file: 'my-note',
  properties: { client: 'Client A', tags: ['a', 'b', 'c'], count: 3, empty: null, 'two words': 'ok' } as Record<string, unknown>,
  page: 2,
  pages: 10,
};

describe('fillPlaceholders', () => {
  it('resolves the built-in placeholders', () => {
    const r = fillPlaceholders('{title} | {date} | {file} | Page {page} of {pages}', ctx);
    expect(r.text).toBe('My Note | 2026-12-04 | my-note | Page 2 of 10');
    expect(r.unknown).toEqual([]);
  });

  it('resolves properties; lists are joined with ", "; missing becomes empty', () => {
    expect(fillPlaceholders('{prop:client}', ctx).text).toBe('Client A');
    expect(fillPlaceholders('{prop:tags}', ctx).text).toBe('a, b, c');
    expect(fillPlaceholders('{prop:count}', ctx).text).toBe('3');
    expect(fillPlaceholders('[{prop:missing}]', ctx).text).toBe('[]');
    expect(fillPlaceholders('[{prop:empty}]', ctx).text).toBe('[]');
    expect(fillPlaceholders('{prop:two words}', ctx).text).toBe('ok');
  });

  it('keeps unknown placeholders verbatim and reports each once', () => {
    const r = fillPlaceholders('{tilte} and {tilte} and {x}', ctx);
    expect(r.text).toBe('{tilte} and {tilte} and {x}');
    expect(r.unknown).toEqual(['{tilte}', '{x}']);
  });

  it('treats an empty {prop:} as unknown', () => {
    const r = fillPlaceholders('{prop:}', ctx);
    expect(r.text).toBe('{prop:}');
    expect(r.unknown).toEqual(['{prop:}']);
  });

  it('returns empty text for an empty template', () => {
    expect(fillPlaceholders('', ctx)).toEqual({ text: '', unknown: [] });
  });

  it('leaves text without braces alone and does not change normalization (toWinAnsi does that)', () => {
    expect(fillPlaceholders('plain text', ctx).text).toBe('plain text');
    const nfd = 'Zürich';
    expect(fillPlaceholders('{prop:city}', { ...ctx, properties: { city: nfd } }).text).toBe(nfd);
  });

  it('does not re-expand placeholder-looking values', () => {
    const r = fillPlaceholders('{title}', { ...ctx, title: '{page}' });
    expect(r.text).toBe('{page}');
  });
});

describe('resolveTitle', () => {
  it('prefers the note title, then the PDF Title metadata, then the file name', () => {
    expect(resolveTitle('Note', 'Metadata', 'file')).toBe('Note');
    expect(resolveTitle(null, 'Metadata', 'file')).toBe('Metadata');
    expect(resolveTitle(null, null, 'file')).toBe('file');
    expect(resolveTitle('  ', '  ', 'file')).toBe('file');
    expect(resolveTitle(null, '  Padded  ', 'file')).toBe('Padded');
  });

  it('works with the PDF Title read by preflight', async () => {
    const withTitle = await preflight(await makeTitledPdf('Annual Plan'));
    const without = await preflight(await makeTitledPdf(null));
    expect(resolveTitle(null, withTitle.title, 'scan-0042')).toBe('Annual Plan');
    expect(resolveTitle(null, without.title, 'scan-0042')).toBe('scan-0042');
  });
});
