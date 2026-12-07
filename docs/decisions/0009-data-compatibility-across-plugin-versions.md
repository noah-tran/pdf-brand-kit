# ADR-0009: Data compatibility across plugin versions

- **Date:** 2026-12-07
- **Status:** Accepted (2026-12-07)

## Context

The owner set the road to 1.0.0 on 2026-12-07: 0.2.x, then 0.3.0 (mobile), 0.4.0 (dossier: merge PDFs), 0.9.0 (release candidate: format freeze and a four-week soak), then 1.0.0. Release 1.0.0 is a data-compatibility promise: kits, `.brandkit.json` packages and note properties written by any released version keep working in every later version, migrated automatically, forever.

A major version would protect nobody. Obsidian installs the newest release whose `minAppVersion` fits (the README says older Obsidian versions keep the last release that supports them), so a user cannot stay on 1.x when 2.0 ships. The promise has to hold across every release.

Version skew is normal. A vault synced between devices holds kits that a newer plugin saved and an older plugin opens, until every device has updated. Mobile support (0.3.0) makes this common.

What the code does today (checked at commit 9f81a2b):

- `parseKit` (`src/core/kit-schema.ts`) migrates an older or missing schema in memory and opens a newer one read-only. A value of the wrong type or out of range takes the default and adds a `FieldError`. Unknown keys are kept in `extra`, and they survive a save because `VaultKitStore.save` sets only the kit's own keys.
- The kit editor disables Save for a read-only kit. For a kit of its own schema with a value it does not know, it shows "Some values in kit.md were invalid and were replaced by defaults: … Save to write the corrected values." If a newer release had added an enum value or widened a range without a schema bump, an older device would offer to overwrite the newer value with the default: silent data loss in a synced vault.
- **Duplicate** of a read-only kit (`VaultKitStore.duplicate`) writes the parsed kit, with defaults in place of the values it does not know, under the newer schema number it read. The copy is then wrong for the newer plugin too.
- **Export** of a read-only kit (`exportKitFlow` in `src/obsidian/kit-sharing.ts`) does the same: the package carries the newer `kitSchema` (`packKit` takes it from the kit) with defaulted values.
- **Import** (`importKitFlow`) checks the package's `kitSchema` but not the kit's own `brand-kit-schema`; `parsed.readOnly` is not used.
- A package with a newer `formatVersion` fails in `unpackKit` with "Unsupported package format version", which the import shows as "Not a brand kit file." instead of the newer-version message.
- `applyNoteOverrides` (`src/core/kit-merge.ts`) returns the `brand-*` properties it ignored, but nothing in `src/obsidian/` shows them.
- Released 0.1.x and 0.2.0 keep unknown keys verbatim when they duplicate or export a read-only kit, but replace unknown values of keys they know by defaults. Those releases cannot be patched.
- Settings: `loadSettings` spreads the saved `data.json` over the defaults and `saveSettings` writes the whole object back (`src/obsidian/main.ts`), so keys an older version does not know survive it.
- No released version changed a range, an enum or a default within one schema number: `src/core/kit-schema.ts` and `src/core/types.ts` are unchanged from 0.1.0 to 0.1.2, and 0.2.0 only added keys, with the bump to schema 2.

## Decision

### 1. The promise

Everything in the frozen surface (section 2) that any released version wrote keeps working in every later version. Old forms are read and migrated in memory; nothing is written back until the user saves. The rules apply from 0.2.1, so the 1.0.0 promise also covers what 0.1.0 to 0.2.0 wrote. A change that would break the promise needs a new ADR and a migration that reads the old form forever.

### 2. The frozen surface

**Kit file (`kit.md` frontmatter), schema 2.** The keys, types, units, allowed values and defaults below are frozen:

| Key | Type and unit | Default | Allowed values |
| --- | --- | --- | --- |
| `brand-kit-schema` | whole number | `2` | 0 or more; above the plugin's own: the kit opens read-only; not a whole number: an error, read as the current schema |
| `name` | text | `New kit` | any; empty takes the default |
| `logo` | path | `""` | safe relative path (the editor takes PNG and JPG); clearable |
| `logo-position` | enum | `header-left` | `header-left`, `header-right`, `footer-left`, `footer-right`, `none` |
| `logo-height-mm` | number, mm | `8` | 1 to 50 |
| `color-primary` | color | `#1F3A93` | `#RRGGBB` or `#RGB`, hex digits in either case |
| `color-secondary` | color | `#555555` | as `color-primary` |
| `font` | enum | `helvetica` | `helvetica`, `times`, `courier` |
| `header-left`, `header-center` | text | `""` | placeholders; clearable |
| `header-right` | text | `{title}` | placeholders; clearable |
| `header-size` | number, pt | `9` | 4 to 200 |
| `header-rule` | boolean | `true` | `true`, `false` |
| `footer-left`, `footer-center` | text | `""` | placeholders; clearable |
| `footer-right` | text | `Page {page} of {pages}` | placeholders; clearable |
| `footer-size` | number, pt | `8` | 4 to 200 |
| `page-numbers` | boolean | `true` | `false` removes every slot that contains `{page}` or `{pages}` |
| `date-format` | text | `YYYY-MM-DD` | moment.js format; empty takes the default |
| `watermark` | boolean | `false` | `true`, `false` |
| `watermark-text` | text | `DRAFT` | placeholders; clearable |
| `watermark-opacity` | number | `0.1` | 0 to 1 |
| `watermark-angle` | number, degrees | `45` | -360 to 360 |
| `watermark-size` | number, pt | `72` | 4 to 200 |
| `watermark-color` | color | `#999999` | as `color-primary` |
| `band-top-mm` | number, mm | `4` | 0 to 50 |
| `band-bottom-mm` | number, mm | `5` | 0 to 50 |
| `band-left-mm`, `band-right-mm` | number, mm | `18` | 0 to 50 |
| `first-page-header`, `first-page-footer`, `first-page-number` | boolean | `true` | `true`, `false` |
| `shrink-content` | boolean | `false` | `true`, `false` |
| `shrink-top-mm`, `shrink-bottom-mm` | number, mm | `0` | 0 to 100; 0 is automatic |
| `watermark-image` | path | `""` | ends in `.png`, `.jpg` or `.jpeg`; clearable |
| `watermark-image-width-pct` | number, percent of the visible page width | `50` | 5 to 100 |
| `first-page-watermark` | boolean | `true` | `true`, `false` |
| `mirror-even-pages` | boolean | `false` | `true`, `false` |
| `letterhead`, `letterhead-first` | path | `""` | ends in `.pdf`; clearable |
| `first-page-letterhead` | boolean | `true` | `true`, `false` |
| `letterhead-fit` | enum | `fit` | `fit`, `stretch` |
| `letterhead-layer` | enum | `under` | `under`, `over` |
| `cover` | boolean | `false` | `true`, `false` |
| `cover-title` | text | `{title}` | placeholders; clearable |
| `cover-subtitle` | text | `""` | placeholders; clearable |
| `cover-date` | text | `{date}` | placeholders; clearable |

The parse rules are frozen too. A missing key takes its default without an error. A value of the wrong type or out of range takes the default and adds a `FieldError`. YAML text such as `"true"` and `"8"` is read as a boolean or a number; a list in a text key is joined with ", ". Enum values are trimmed and lower-cased; colors, paths and `date-format` are trimmed. An emptied clearable key means "no text" or "no file"; an emptied other key takes the default. Paths are relative to the kit folder, use `/`, and pass `isSafeRelativePath`. Unknown keys are kept.

**Kit folder.** `<kits root>/<kit folder>/kit.md`, with `assets/` and `blocks/` beside it. The default kits root is `Brand kits` (setting `kitsRoot`). A folder is a kit only when it holds `kit.md`. The Markdown body below the frontmatter belongs to the user and is kept as written. Content blocks are embedded by their vault path, so this layout must not move.

**Kit package (`.brandkit.json`).** `format: "brand-kit"`, `formatVersion: 1`, a whole-number `kitSchema`, `kit` (the frontmatter object), `body` (text) and `files`, each entry `{ path, base64 }` or `{ path, text }` (exactly one of the two). Only paths under `assets/` and `blocks/` are written; text entries are `blocks/*.md` and `blocks/*.txt`. At most 20 MB decoded (`src/core/kit-package.ts`). The cap may rise, never fall.

**Note properties.** The note of a PDF is the note with the same base name in the same folder. `brand` names a kit: the exact folder name first, then a folder name or a kit name compared without case; a list uses its first item (`src/obsidian/note-context.ts`). The note's `title` property feeds `{title}`. `brand-<key>` overrides the keys listed in `OVERRIDABLE_KEYS` (`src/core/types.ts`): a boolean key takes `true` or `false` (also as text), a text key takes any single value or list, and an empty text clears the slot. Any other property that starts with `brand-` is ignored (`src/core/kit-merge.ts`). Keys are added to `OVERRIDABLE_KEYS`, never removed.

**Placeholders.** `{title}`, `{date}`, `{page}`, `{pages}`, `{file}` and `{prop:<key>}` keep their meaning ([TRD §2.3](../TRD.md#23-data-model)). An unknown placeholder is printed as written, with a warning.

**Command ids.** `stamp-current-pdf`, `stamp-pdf`, `stamp-pdf-from-disk`, `stamp-latest-pdf`, `create-kit`, `edit-kit`, `set-default-kit`, `export-kit`, `import-kit`, `import-rhino-theme`, `insert-content-block` (`src/obsidian/main.ts`). Users bind hotkeys to them. Ids are added, never renamed, removed or reused.

**Files the plugin writes.**

- The stamped copy, `<name><suffix>.pdf` next to the input, where the suffix is the `outputSuffix` setting (default: a space and `(branded)`). When the name is taken, " 2", " 3" and so on go before `.pdf` (`defaultOutputName` in `src/obsidian/stamp-service.ts`, `uniquePath` in `src/obsidian/vault-utils.ts`).
- The overwrite backup `<name>.pdf.brandkit-backup`, next to the original.
- The export `<kit name>.brandkit.json` in the vault root, numbered the same way.

**Output guarantees.** For every stamped PDF:

- The input file is unchanged, unless the user chose to overwrite it.
- Info (Title, Author, Subject, Keywords, Creator, Producer, CreationDate, ModDate), the XMP bytes, the outline, links and destinations are kept ([PRD §2.4](../PRD.md#24-v1-scope), F5; [TESTING-GUIDE §2.2](../TESTING-GUIDE.md#22-core-tests-in-detail)).
- A signed or certified input is saved as an incremental update whose prefix is exactly the input's bytes.
- The stamp's drawing is marked as artifacts ([TRD §5.5.11](../TRD.md#5511-stamped-content-marked-as-artifacts-d24)).
- The cover's page label is "Cover" wherever page labels can be added ([TRD §5.5.9](../TRD.md#559-cover-page-f23)).
- Layout: the same kit on the same input puts every stamped item at the same position, within 0.5 pt, in every later version. New layout behavior comes behind a new key whose default keeps the old layout, as schema 2 did ([TRD §5.3](../TRD.md#53-kit-schema-v2)). A fix of a visible defect may move items; its CHANGELOG `Fixed` entry says what moves.
- From 0.2.1, every stamped page and cover carries the mark of [ADR-0010](0010-mark-stamped-output-pdfs.md).

**Settings (`data.json`).** Not a user-facing format, but additive only: keys are added; an existing key never changes its type or meaning; a retired key is ignored and its name is never reused.

**Not covered.** These may change in any release: UI text, labels and notices; CSS classes; warning codes and messages (`StampWarningCode`); the TypeScript API of `src/core` and `src/importers`; the bytes of a stamped file (object numbers, compression, operator layout), as long as the guarantees above hold; the order of keys and the YAML formatting in `kit.md`; how the Rhino theme importer maps fields (the kits it created are covered); speed and memory use. `date-format` is read by the moment.js that Obsidian bundles; the plugin promises no more than Obsidian does.

### 3. Change rules

1. **Every kit change bumps `brand-kit-schema`.** A new key, a new enum value, a widened range, a new accepted path extension or a new meaning of an existing value raises `KIT_SCHEMA_VERSION` by one and registers `MIGRATIONS[n]`, as an identity step when nothing moves (as `MIGRATIONS[1]` is). Within one schema number, nothing that `parseKit` accepts or rejects changes. An older plugin then opens the newer kit read-only instead of replacing the values it does not know with defaults.
2. **Prefer a new key to a new value of an existing key.** Released 0.1.x and 0.2.0 keep unknown keys when they duplicate or export a read-only kit, but replace unknown values of keys they know. A feature that needs a new value of an existing key (for example a third `letterhead-fit`) goes into a new key while those releases are in use, unless this ADR is revised.
3. **Nothing narrows.** A key, an enum value or a range that a released schema accepts stays accepted. Defaults of existing keys never change, because a kit that omits a key takes its default; a better starting value for new kits goes into what `VaultKitStore.create` writes. A value that must go away is mapped to its successor by a migration.
4. **Old formats are read forever.** Kit schemas 0, 1, 2 and every later one; package `formatVersion` 1 with any `kitSchema` up to the current one. Migrations are never deleted.
5. **Nothing writes a kit it cannot read.** An older plugin opens a newer kit read-only and may stamp with it, with the warning "This kit was made with a newer version of the plugin. Results may differ." Save stays disabled. Duplicate copies the frontmatter as written and changes only `name`. Export writes the frontmatter as written, with its own `kitSchema`. Import refuses a package whose `formatVersion`, `kitSchema` or kit `brand-kit-schema` is newer, with "This kit was made with a newer version of the plugin."
6. **Note properties.** An older version ignores `brand-*` properties it does not know, and the README says so. New overridable keys are always named `brand-<kit key>`.
7. **Obsidian version.** `minAppVersion` may rise in a minor release; the README names the last release for older Obsidian versions.
8. **New surfaces** (such as the dossier notes of 0.4.0) carry a format version of their own from their first release and follow rules 1 to 5. It may not ship with an "experimental" exemption: the owner decided on 2026-12-07 (question 4, option B) that the data format is versioned and migrated like kits from its first release.

### 4. Enforcement

Tests (`npm test` runs them in CI):

1. **Schema manifest** (new). A manifest per schema, `test/fixtures/compat/schema-<n>.json`, lists every key with its type, default, range, enum values, path extensions, and whether it is clearable and overridable. The test builds the manifest from the code and requires it to equal the file for `KIT_SCHEMA_VERSION`. It also requires each schema's manifest to extend the one before: no key removed, type and default unchanged, ranges only widened, enum values, extensions and overridable keys only added. A change without a bump fails here. Today `test/kit-schema.test.ts` pins only the defaults.
2. **Release corpus** (new), `test/fixtures/compat/<version>/`, never edited after its release: the frontmatter that release's `serializeKit` writes for a sample kit with every key set away from its default, a hand-written frontmatter without a schema key, a package from that release's `packKit` with an asset and a block, and note properties with `brand` and `brand-*` overrides. HEAD reads every kit and package with no `FieldError` and the expected values and asset bytes, and applies the overrides. Backfill 0.1.0, 0.1.1, 0.1.2 and 0.2.0 from their tags.
3. **Golden output.** For each release, the text and image positions of the fixture PDFs stamped with that release's corpus kit; HEAD matches within 0.5 pt. `test/stamp-snapshot.test.ts` does this for 0.1.2 today.
4. **Writers never default.** Duplicate, Export and Import of a kit with a newer schema and an unknown enum value keep the value as written, or refuse.
5. **Skew check** at each release (a script in `scripts/`, listed in RELEASE.md): the `parseKit` of every earlier tag reads HEAD's newest corpus kit read-only when HEAD's schema is newer, and without errors when it is not.
6. **One-vault upgrade** (manual, TESTING-GUIDE checklist): a vault made with 0.1.2 (two kits, a default kit, notes with `brand` and overrides, an exported package) is opened with the release candidate. Everything stamps as before, and no kit file changes until Save. Run at every minor release and at 0.9.0.

### 5. Code changes for 0.2.1

1. `src/core/kit-schema.ts`: export the manifest data for test 1 (a `kitSchemaManifest()` or the tables `RANGES` and `PATH_EXTENSIONS`, which are module-private today). The tables themselves are complete: all four enum keys are in `ENUM_KEYS` and validated, and every numeric key except the schema key has a range.
2. `VaultKitStore.duplicate`: for a read-only kit, write the frontmatter as read and change only `name`. `load` already has the raw frontmatter; `LoadedKit` needs to carry it.
3. `exportKitFlow`: for a read-only kit, pack the frontmatter as read; its `kitSchema` is then its own schema.
4. `importKitFlow`: refuse when `parsed.readOnly`.
5. `unpackKit` and `importErrorMessage`: a whole-number `formatVersion` above 1 shows the newer-version message.
6. Kit editor: for a read-only kit, the parse-issue notice must not invite a save (Save is disabled there); it says that those values are kept in `kit.md`.
7. Stamp dialog: list ignored `brand-*` properties (the owner agreed on 2026-12-07, question 2).
8. Tests 1 to 4 with the corpus, the script of test 5 and the checklist item of test 6.

## Alternatives considered

1. **Breaking changes in a major version (SemVer):** Obsidian updates users to the newest release that fits their Obsidian version, so a major number warns nobody in time. Rejected.
2. **Bump the schema only for new keys:** an older editor turns an unknown value of a known key into the default and offers to save it. Rejected.
3. **Make the plugin keep unknown values instead of defaulting them:** cannot reach the released versions that would need it, and for a kit of the plugin's own schema it would change the approved save behavior ([TRD §5.4](../TRD.md#54-migration-from-schema-1-to-2)). Redundant once rule 1 is enforced by test 1. Rejected.
4. **A list of features in the kit instead of one schema number:** older devices would go read-only only for kits that use a feature they lack, but 0.1.x and 0.2.0 understand only the number, so two mechanisms would live forever. Rejected.
5. **Write the lowest schema that can express the kit:** fewer read-only kits on older devices, but a second write path whose bugs are exactly the silent-loss kind this ADR prevents. Rejected for now; reconsider if users report read-only kits after 0.3.0.
6. **Freeze UI text and warning codes too:** nothing the user stores depends on them, and freezing them would block fixes. Rejected.

## Consequences

- **Positive:** no silent loss of kit values in synced vaults with mixed versions; kits, packages and notes from every release keep working; CI fails on a schema change without a bump; a clear line between what is frozen and what may change.
- **Negative / Trade-offs:** once any device saves a kit with a newer plugin, older devices see it read-only until they update; migrations, manifests, corpus files and golden outputs accumulate with every release; defaults of existing keys can never change; layout fixes must be announced; new features prefer new keys while 0.1.x and 0.2.0 are in use.

## Questions for the owner

Answered by the owner on 2026-12-07.

1. **May a new placeholder ship without a schema bump?** Recommendation: yes. An older version prints an unknown placeholder as written and warns, so nothing in the kit is lost, while a bump would make the whole kit read-only on older devices for a small addition. **Answer: yes.**
2. **Show ignored `brand-*` properties in the stamp dialog from 0.2.1?** Recommendation: yes, one line under "Using 'Client A' from note properties (2 overrides)", naming the properties this version does not use. It is the only way an older device can tell the user that a newer override was skipped. **Answer: yes, one line.**
3. **Duplicate and Export of a read-only kit: copy as written, or refuse?** Recommendation: copy as written. The user keeps both actions, and the copy or package is exactly as good as the original for a newer plugin. **Answer: copy as written.**
4. **May a new surface (the 0.4.0 dossier note format) first ship as "experimental"?** Option A: the format may change in the next minor release without a migration, behind a visible "experimental" label in the UI and the README. Option B: the label covers behavior and UI only; the data format is versioned from its first release and migrated like kits. Recommendation: B, because the promise covers data from any released version and A would make 0.4.0 dossiers the one exception; the cost of B is one version key and a migration table from the start. **Answer: option B. The 0.4.0 dossier note format is versioned and migrated like kits from its first release; there is no "experimental" exemption.**

## Follow-up doc changes

Approved by the owner on 2026-12-07 (these docs are `Approved`, so each edit is recorded in the doc's change log):

- **TRD §2.3, "Rules" under the kit config** (the bullet that starts "`brand-kit-schema` is an integer", l.139 at 9f81a2b): add "Every kit change (a new key, enum value or path extension, a widened range, a new meaning) raises it by one and registers a migration step (ADR-0009). Nothing writes a kit with a higher schema: Duplicate and Export copy it as written, Import refuses it." Add a bullet: "Keys, enum values and ranges are never removed or narrowed, and the defaults of existing keys never change."
- **TRD §2.3, per-note properties** (the `brand-<key>` row, l.148): "for the keys in `OVERRIDABLE_KEYS` (`src/core/types.ts`; schema 2 additions in §5.3). Older versions ignore `brand-*` properties they do not know."
- **TRD §2.3, placeholders** (after l.160), if question 1 is answered yes: "A new placeholder may be added without a schema bump; older versions print it as written, with an `unknown-placeholder` warning."
- **TRD §2.3, single-file kit** (l.178): add "A package whose `formatVersion`, `kitSchema` or kit `brand-kit-schema` is above the plugin's is refused with 'This kit was made with a newer version of the plugin.' The 20 MB cap may rise, never fall."
- **TRD §2.3, plugin settings** (l.182): add "Additive only: keys are added, never renamed, retyped or reused (ADR-0009)."
- **TRD §5.4** (the bullet "A kit with a schema above 2 opens read-only, as today.", l.442): add "Duplicate and Export copy it as written; Import refuses it (ADR-0009)."
- **TRD, new subsection "2.7 Compatibility across versions"**: the frozen surface and the change rules of this ADR, or a pointer to it.
- **APP-FLOW §2.5, Import row** (l.142) **and the 0.2.0 messages list** (the row "Import, newer schema", l.349): the newer-version message also covers a newer `formatVersion` and a package whose kit has a newer schema.
- **APP-FLOW Flow 4, step 3** (l.100), if question 2 is answered yes: the dialog also names the `brand-*` properties this version does not use.
- **APP-FLOW Flow 5**: Duplicate and Export of a kit made with a newer version copy it as written.
- **PRD:** record the owner decisions of 2026-12-07 (the road to 1.0.0 and the data-compatibility promise), and the 0.2.1 scope: section 5 of this ADR and the stamp mark of ADR-0010.
- **TESTING-GUIDE §2.2 and §2.3:** the schema manifest test, the release corpus, golden output per release and the skew check; **§2.4:** the one-vault upgrade check.
- **RELEASE.md:** before tagging, add the release's corpus (`test/fixtures/compat/<version>/`) and golden output, and run the skew script against every earlier tag; at 0.9.0, freeze the formats.
- **IMPLEMENTATION-PLAN:** the 0.2.1 tasks of section 5.
- **README:** a "Compatibility" section: older versions open kits made with newer versions read-only and can still stamp with them; update every device; older versions ignore `brand-*` properties they do not know.
- **AGENTS.md, project rules:** "Every kit change bumps `brand-kit-schema` (ADR-0009); the schema manifest test fails otherwise."
