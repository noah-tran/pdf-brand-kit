import { describe, expect, it } from 'vitest';
import { assetsToRemove } from '../src/core';

describe('assetsToRemove', () => {
  it('removes a copy that no kept field refers to (Cancel after a pick)', () => {
    expect(assetsToRemove(['assets/letterhead.pdf'], [])).toEqual(['assets/letterhead.pdf']);
  });

  it('keeps a copy the saved kit refers to', () => {
    expect(assetsToRemove(['assets/letterhead.pdf'], ['assets/letterhead.pdf'])).toEqual([]);
  });

  it('removes only the copies that were replaced or cleared before the save', () => {
    const copied = ['assets/a.pdf', 'assets/b.pdf', 'assets/c.png'];
    expect(assetsToRemove(copied, ['assets/b.pdf', 'assets/other.png'])).toEqual(['assets/a.pdf', 'assets/c.png']);
  });

  it('never lists a path that was not copied this session (a file already in assets/ stays)', () => {
    expect(assetsToRemove([], ['assets/old.pdf'])).toEqual([]);
    expect(assetsToRemove(['assets/new.pdf'], ['assets/old.pdf'])).toEqual(['assets/new.pdf']);
  });

  it('compares paths without regard to case, slash style or a leading ./', () => {
    expect(assetsToRemove(['assets/Letterhead.PDF'], ['assets/letterhead.pdf'])).toEqual([]);
    expect(assetsToRemove(['assets/a.pdf'], ['assets\\a.pdf'])).toEqual([]);
    expect(assetsToRemove(['assets/a.pdf'], ['./assets/a.pdf'])).toEqual([]);
  });

  it('lists a file once and ignores empty paths', () => {
    expect(assetsToRemove(['assets/a.pdf', 'assets/a.pdf', ''], ['', 'assets/b.pdf'])).toEqual(['assets/a.pdf']);
  });

  it('keeps a file when any field still refers to it (the same file in two pickers)', () => {
    expect(assetsToRemove(['assets/shared.pdf'], ['', 'assets/shared.pdf'])).toEqual([]);
  });
});
