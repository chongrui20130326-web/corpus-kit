# Corpus Cleaning Validation Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement task by task in this session.

**Goal:** Test all 38 source novels and fix structural cleaning failures with general, model-approved strategies.

**Architecture:** Keep the model console as the only gateway. Add a source-heading profiler and structured model path alongside existing semantic indexing. Persist per-file validation and exact-request checkpoints in an isolated output directory.

**Tech Stack:** Node.js ESM, native node:test, existing LocalAI console and Prompt registry.

**Spec:** ../specs/2026-11-15-corpus-clean-validation-design.md

## Global Constraints

- Preserve the 38 original files and the official library.
- No book-name-specific production conditions or target chapter counts.
- Every source title is accounted for by an explicitly model-approved source template or individual model review, recorded as separate counts.
- Preserve original positions, titles, units and volume context; report source defects separately.

## Review Focus

- Compound or prefixed chapter titles: parse ordinal after the volume/part name.
- Repeated adjacent titles versus repeated chapter numbers after volume resets: keep correct source boundaries.
- Model failure, malformed JSON or unknown ids: explicit failure and resumable evidence.
- Source chapter headings ending with punctuation: do not discard authentic titles.
- Source defects and ambiguous unnumbered structure: record uncertainty rather than inventing a clean pass.

### Task 1: Baseline and validation journal

**Files:** tools/validate-novel-corpus.mjs, out/corpus-validation/inventory.json, test/corpus-validation.test.mjs.

- [x] Inventory all 38 files and decode them with the existing decoder.
- [x] Save source fingerprints, independent structural observations and representative heading samples.
- [x] Implement sequential full cleaning, exact model-response checkpoints, progress journal and final per-book status.
- [x] Verify resumption skips only complete unchanged results and preserves failures for review.

### Task 2: General source-heading profiles

**Files:** tools/clean-number/heading-profile.mjs, test/heading-profile.test.mjs.

- [x] Write failing source-format tests for ordinary, prefixed, volume-name, space-number, financial/abbreviated numeral and duplicate headings.
- [x] Implement pure parsing and structure confidence; keep suspicious prose separate.
- [x] Verify source positions and ordinal/title preservation, including punctuation-ended titles.

### Task 3: Model-selected strategies

**Files:** tools/clean-number/chapter-index.mjs, prompts/clean-structure-strategy.prompt, prompts/clean-structure-review.prompt, core/prompt-templates.mjs, test/chapter-strategy.test.mjs.

- [x] Test that strategy choice is based on source evidence and unsupported/failed decisions cannot silently produce a directory.
- [x] Ask the local model to approve heading families; match unambiguous source templates and individually review remaining candidates in bounded batches.
- [x] Preserve semantic fallback and publish strategy/validation metadata.
- [x] Register strategy Prompt files as editable children of the clean feature.
- [x] Run existing tests and focused regressions.

### Task 4: All-file validation and correction

- [x] Run each of the 38 files through the actual tool service, saving cleaned output and directory evidence.
- [x] Compare source title coverage, outliers, source discontinuities, book names and numbering coverage.
- [x] Inspect each failure; adjust only the responsible strategy or Prompt and rerun affected books plus previous passing formats.
- [x] Validate isolated number/import output where needed; never overwrite source text.
- [x] Produce an honest report with every book's final status and any source defects or unresolved ambiguities.
- [x] Run npm test, review final changes, restart this workspace's backend and verify active API behavior.

## Execution ledger

- Inventory: 38 TXT files, 135552904 decoded characters, mixed UTF-8/GB18030.
- Initial evidence: original anchored detector misses volume names between 卷 and 章, arbitrary part prefixes, space-number headings and 折/廿/卅 numerals. Some books contain dense or duplicate title copies. These are structural problems, so broadening a single prose Prompt alone would increase cross-book interference.
- Ruling: use model-approved template matching for structurally clear source headings, with separate counts for individual semantic review — full per-title review on regular large novels repeatedly misclassified genuine headings and generated malformed or unknown-id responses — risk is mitigated by source-span checks, conditional template confidence, source-TOC exclusion, and full source-heading coverage audit. Short mixed numbering/report documents retain the original semantic path.
- Fresh code review identified source-prefix deletion, stale duplicate ranges after repair, false source-TOC restoration and missed overlong boundary candidates. Regression tests were added for each concrete reproduction; original source preservation is checked separately from coverage of already-cleaned numbered output.

- Final corrections: linear invisible-space scanning; atomic confirmed titles in numbering; identical heading normalization in directory and body; source duplicate title boundaries; HTML navigation/TOC exclusion; numbered narrative lists and decimal units; author update/correction references; safe handling of the sole missing root JSON brace.
- Read-only fresh review reproduced four false-removal cases and a TOC/body boundary case; each received a concrete regression test. Later corpus evidence drove numeric-list hierarchy and compound chapter/volume format tests.

- Acceptance complete: 38/38 current-revision cleaning and numbering runs pass; source fingerprints unchanged; 11 non-heading source references manually verified; no unresolved heading audits. Three representative number/import runs and the largest-file fresh HTTP clean/number/import run preserve all body sentence IDs without duplicates. 103 tests pass. Backend 4175 restarted; frontend 4176 and the unchanged three-book library respond successfully.
