import type { Kit } from '../core/types';
import type { FieldError } from '../core/types';

/** One row in the kit list. `id` is stable (the kit folder name). */
export interface KitSummary {
  id: string;
  name: string;
  /** Path of the kit's config note (`kit.md`). */
  path: string;
  /** Set when the config note could not be read cleanly. */
  error?: string;
}

export interface LoadedKit {
  kit: Kit;
  body: string;
  /** Keys that are not part of the schema; preserved on save. */
  extra: Record<string, unknown>;
  /** The frontmatter of `kit.md` exactly as read (not migrated, not defaulted). Duplicate and Export copy it for a read-only kit. */
  frontmatter: Record<string, unknown>;
  errors: FieldError[];
  /** True when the kit was written by a newer schema version. */
  readOnly: boolean;
}

/** Storage port for brand kits. The v1 implementation is `VaultKitStore`. */
export interface KitStore {
  list(): Promise<KitSummary[]>;
  load(id: string): Promise<LoadedKit>;
  /** Writes kit keys into the config note. Unknown keys and the body are kept unless `body` is given. */
  save(id: string, kit: Kit, body?: string): Promise<void>;
  readAsset(id: string, path: string): Promise<Uint8Array>;
  writeAsset(id: string, path: string, data: Uint8Array): Promise<void>;
  /** Moves one asset file to the trash: true when it was trashed, false when it was not there. Throws when it could not be removed. */
  removeAsset(id: string, path: string): Promise<boolean>;
  remove(id: string): Promise<void>;
}
