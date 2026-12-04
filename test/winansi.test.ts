import { describe, expect, it } from 'vitest';
import { StandardFontEmbedder, StandardFonts } from '@cantoo/pdf-lib';
import { toWinAnsi } from '../src/core';
import { isWinAnsi } from '../src/core/winansi';

describe('toWinAnsi', () => {
  it('keeps ASCII and Latin-1 text', () => {
    expect(toWinAnsi('Hello, world 123')).toEqual({ text: 'Hello, world 123', replaced: [] });
    expect(toWinAnsi('Zürich café ©  ')).toEqual({ text: 'Zürich café ©  ', replaced: [] });
  });

  it('keeps the typographic characters WinAnsi has', () => {
    const s = '– — ‘ ’ “ ” … • € ™ ‚ „ † ‡ ‰';
    expect(toWinAnsi(s)).toEqual({ text: s, replaced: [] });
  });

  it('replaces characters outside WinAnsi with ? and lists each once', () => {
    const r = toWinAnsi('Zürich ok, 日本 not 日');
    expect(r.text).toBe('Zürich ok, ?? not ?');
    expect(r.replaced).toEqual(['日', '本']);
  });

  it('counts an astral character as one replacement', () => {
    const r = toWinAnsi('smile \u{1F600}!');
    expect(r.text).toBe('smile ?!');
    expect(r.replaced).toEqual(['\u{1F600}']);
  });

  it('composes decomposed input (NFC) so it stays drawable', () => {
    expect(toWinAnsi('Zürich')).toEqual({ text: 'Zürich', replaced: [] });
  });

  it('maps look-alikes, spaces and zero-width characters', () => {
    expect(toWinAnsi('a−b → c').text).toBe('a-b -> c');
    expect(toWinAnsi('a\tb\nc d').text).toBe('a b c d');
    expect(toWinAnsi('a​b­c﻿').text).toBe('abc');
    expect(toWinAnsi('a−b').replaced).toEqual([]);
  });

  it('does not report a literal question mark', () => {
    expect(toWinAnsi('what?')).toEqual({ text: 'what?', replaced: [] });
  });

  it('handles the empty string', () => {
    expect(toWinAnsi('')).toEqual({ text: '', replaced: [] });
  });
});

describe('WinAnsi table matches the pdf-lib encoder', () => {
  const embedder = StandardFontEmbedder.for(StandardFonts.Helvetica as unknown as Parameters<typeof StandardFontEmbedder.for>[0]);
  it('agrees for every BMP code point', () => {
    const mismatches: string[] = [];
    for (let cp = 0; cp < 0x10000; cp++) {
      if (cp >= 0xd800 && cp < 0xe000) continue;
      const encodes = embedder.encodeText(String.fromCharCode(cp)).toString() !== '<3F>' || cp === 0x3f;
      if (encodes !== isWinAnsi(cp)) mismatches.push(cp.toString(16));
    }
    expect(mismatches).toEqual([]);
  });
});
