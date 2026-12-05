// Which files the kit editor must remove from the kit's assets/ folder when a session ends. A picker copies
// its file into assets/ at once, so a Cancel (or a rejected file) would leave the copy behind. The rule
// is kept here, pure, so it is tested without the editor. PURE: no Obsidian, Node or DOM APIs.

/** Path as compared: slashes, no leading "./", and lower case (a vault on Windows or macOS is case-insensitive). */
function comparable(path: string): string {
  return path.replace(/\\/g, '/').replace(/^(\.\/)+/, '').toLowerCase();
}

/**
 * The files to remove: those copied into assets/ during the editor session that no kept field refers to.
 *
 * - `copied`: only paths the editor itself created this session (it picks a path that did not exist, so
 *   a file that was in assets/ before the editor opened is never listed; this function trusts that and
 *   never invents a path that is not in `copied`).
 * - `referenced`: every path a field still refers to: the saved kit's files (the kit as loaded when the
 *   editor closes without saving, the saved kit after a save), plus the editor's current fields when the
 *   check runs before the session ends.
 *
 * The result has each file once, in the order of `copied`, as it was written in `copied`.
 */
export function assetsToRemove(copied: Iterable<string>, referenced: Iterable<string>): string[] {
  const keep = new Set<string>();
  for (const path of referenced) if (path !== '') keep.add(comparable(path));
  const seen = new Set<string>();
  const remove: string[] = [];
  for (const path of copied) {
    if (path === '') continue;
    const key = comparable(path);
    if (keep.has(key) || seen.has(key)) continue;
    seen.add(key);
    remove.push(path);
  }
  return remove;
}
