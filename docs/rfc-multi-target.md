# RFC: Multi-Target Output in Audition

- **Status:** Draft
- **Repo:** `gavmor/audition` (fork of `benchristel/audition`)
- **Motivation:** Support rendering multiple discrete linguistic representations—specifically `transliteration`, `ipa`, and `dinlih` (Neo-Chakobsa script via `Chakobsa.ttf`)—from a single `.md.au` source, `lexicon.csv`, and `morphology.yaml`, without duplicating passages or baking target-specific forms into flat gloss IDs.

## 1. Problem

`src/main.ts` currently binds one `lexicon.csv` (`translation` column) and one `morphology.yaml` per directory, emitting a single string per `__...__` span. Producing three discrete outputs (`transliteration`, `ipa`, `dinlih`) today requires either duplicating every passage with terminal tags or maintaining separate build directories.

## 2. Core Design Principles

### 2.1 Imperative Shell, Pure Core
All CLI flag parsing, file reads (`lexicon.csv`, `morphology.yaml`, `.md.au`), and file writes live in the outer imperative shell (`src/main.ts`). Target resolution, stem selection, morphological evaluation, `post:` transforms, and result assembly live in a pure core over immutable data, with no shared mutable state (in particular, `post:` regexes must not carry stateful `/g` or `/y` `.lastIndex` state across calls).

### 2.2 Sum & Product Types (Make Illegal States Unrepresentable)
- **Output mode:** Discriminated union `SingleTarget(target) | MultiTarget(nonEmptyTargets)` rather than ad-hoc `targets.length > 1` checks.
- **Per-target fallback policy:** Explicit sum type rather than silent fallback to `translation`:
  - `RequireExplicit` — target stem must be present in its `lexicon.csv` column; missing stems fail/report explicitly rather than emitting plausible-looking wrong output (critical for `ipa`).
  - `ConvertFrom(sourceTarget)` — derive from another target's output (e.g. `dinlih` from `transliteration`, or `ipa` via deterministic G2P rules), overridden when the target's own `lexicon.csv` column is non-empty.
  - `FallbackTo(sourceTarget)` — use `translation` (or `sourceTarget`) when the target column is absent.
- **Target configuration:** Product type `TargetConfig` bundling `column`, `fallbackPolicy`, optional `inflections` / `compound` overrides, `post` rules (`{ pattern, replacement }[]`), and `capPolicy` (`ApplyCap | NoOp`, since capitalization is meaningless or destructive for `ipa` and `dinlih`).
- **Total config parsing:** Unknown `--targets` names or malformed `post:` regexes return an explicit `Result` (`Success | Failure`) rather than throwing mid-pipeline.

### 2.3 Preserve Nested Gloss Evaluation & Separate Presentation
- Keep Audition's existing recursive/nested gloss evaluation semantics so `CAP` tags and morphological composition work as they already do, while isolating Latin-spelling inflection rules from `ipa` or `dinlih` stems when a target provides its own rules or `ConvertFrom` source.
- The pure core returns an ordered list of named results (`{ target, result }[]`) for each `__...__` span. Presentation formatting (plain text for single target vs. `<span class="au-target au-<target>">` or block lines for multi-target, plus `-s` `<x-out>`/`<x-src>` wrapping) is a separate layer after evaluation.

### 2.4 Stratified Layering
1. **Bottom (utilities):** Stateless regex-chain helpers, CSV/YAML parsing, markup/escaping helpers.
2. **Middle (domain):** `TargetConfig`, fallback/conversion policy resolution, morphological evaluation, `post:` transforms, `Translator`.
3. **Top (shell):** `src/main.ts` CLI `--targets` resolution, reading `morphology.yaml`, and emitting `.md`.

## 3. Target Model for Neo-Chakobsa

1. **`transliteration`** — Primary target; reads `translation` from `lexicon.csv` + `inflections:` / `compound:` in `morphology.yaml`.
2. **`ipa`** — `RequireExplicit` or `ConvertFrom("transliteration")` via grapheme-to-IPA `post:` rules, with explicit `ipa` column overrides in `lexicon.csv` for irregular lexical stress, and `capPolicy: NoOp`. Never silently falls back to raw Latin `translation`.
3. **`dinlih`** — `ConvertFrom("transliteration")` + `post:` orthographic normalization for `Chakobsa.ttf` (which uses OpenType ligatures over Latin romanization, with specific spacing/punctuation conventions such as `replaceAll(' ', ' \u00A0 ')` and space-before-period), plus optional `dinlih` column overrides in `lexicon.csv` for any non-1:1 glyph inputs, and `capPolicy: NoOp`.

## 4. Algebraic Laws & Verification

1. **Backward-compatibility law (including CLI):** Running with no `targets:` block (or single default `transliteration` target) produces byte-for-byte identical output to upstream `benchristel/audition`—covering `-s`, unresolved `(??)` glosses, whitespace, and error exit codes.
2. **Explicit-fallback law:** Only targets configured with `FallbackTo(X)` fall back to `X`; `RequireExplicit` surfaces missing forms instead of substituting `translation`.
3. **Target-independence law:** The core string produced for target `X` in multi-target mode equals the core string produced by `--targets X` alone, regardless of target order.
4. **Additional test coverage:** Target ordering, invalid regexes, missing forms, HTML escaping, and statelessness across repeated regex applications.
