# ADR-0002: English-only plugin with standard PDF fonts

- **Date:** 2026-12-04
- **Status:** Accepted

## Context

An early throwaway prototype stamped Vietnamese text using `@pdf-lib/fontkit` and a bundled Be Vietnam Pro font. That adds about 460 KB gzip to the bundle (the library with fontkit is ~640 KB against ~180 KB without; see research Q1 and Q2) and brings font subsetting, glyph coverage and Unicode normalization (NFC) risks. Vietnamese is not needed for v0.1, and the owner decided the plugin is English-only for now.

## Decision

Kits choose one of the standard PDF fonts (Helvetica, Times, Courier) through the `font` key. Text is encoded with WinAnsi (Windows-1252: Western European letters plus a few typographic characters). Characters outside WinAnsi are replaced with `?` and reported as an `unsupported-characters` warning. The plugin bundles no font and no `@pdf-lib/fontkit`. Custom TTF fonts and non-Latin scripts are a possible later feature.

## Alternatives considered

1. **Bundled Unicode font (Be Vietnam Pro):** covers Vietnamese and Latin with one default font, as the prototype did. Rejected for v0.1: roughly 460 KB gzip more, a font licence to ship (OFL), and subsetting and glyph-coverage risks, for a language not needed now.
2. **User-supplied TTF through fontkit:** most flexible, kits could use any script the font covers. Rejected for v0.1: same fontkit weight and risks, plus validation and error handling for arbitrary font files. Kept as a later option.

## Consequences

- **Positive:** smaller bundle and faster load, no font licence to ship, simpler core (`winansi.ts` replaces `fonts.ts`), no subsetting failure mode.
- **Negative / Trade-offs:** no Vietnamese, Cyrillic, Greek, CJK, Thai, Arabic or Indic text in stamps, and kits cannot use a brand typeface. Users with such text see `?` and a warning. Decision D6 (bundled default font) becomes N/A. Adding custom fonts later needs a new ADR that supersedes this one.
