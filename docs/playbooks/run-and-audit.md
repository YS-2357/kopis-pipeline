---
type: Playbook
title: Run and Audit Playbook
description: Operating procedure for running incremental sync, local OCR, LLM extraction, delta export, and verification checks safely.
tags: [kopis, playbook, operations, verification]
generated:
  by: "antigravity/gemini-neon"
  at: "2026-12-21T12:06:00Z"
sources:
  - id: agents-guide
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/AGENTS.md
    title: Repository Agent Guide
  - id: pkg-json
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/package.json
    title: Package Scripts Manifest
  - id: env-example
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/.env.example
    title: Environment Configuration Example
  - id: extract-script
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/extract-credits-llm.ts
    title: LLM Credit Extraction Runner
  - id: export-script
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/export-dataset.ts
    title: CSV and XLSX Exporter
  - id: search-actors
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/search-actors.ts
    title: Actor Search Batch Script
---

Use this playbook to run `kopis-pipeline` locally without violating KOPIS rate limits, leaking credentials, or mutating source workbooks. For architecture details, see [Pipeline Architecture](../references/pipeline-architecture.md).

## Safety Rules

- Keep `KOPIS_API_KEY` only in `.env` (auto-loaded by Bun); never print, log, or commit the key or any request URL containing `service=`.[^agents-guide]
- Run at most one KOPIS API process per IP at the default throttle (`KOPIS_MIN_INTERVAL_MS=100`, 10 req/s; hard limit 20 req/s).[^agents-guide] [^env-example]
- Keep personal paths, Google Drive folder IDs, and private datasets out of tracked files; pass them via `.env` or CLI flags.[^agents-guide]
- Run `bun run typecheck && bun test` before committing any code change.[^agents-guide]

# Examples

## 1. Sync Existing Snapshot Rows First

```bash
bun run sync -- --skip-incremental
```

Pass `--max-seconds <N>` to bound a test batch, or omit `--skip-incremental` to also collect post-snapshot incremental performances.[^pkg-json]

## 2. Run Local Apple Vision OCR

```bash
bun run ocr -- --concurrency 4
```

Temporary images are removed immediately after recognition; rows whose image downloads all fail are marked `ocr_status = 'error'` for targeted retry.[^pkg-json]

## 3. Extract Structured Credits with Local Ollama

```bash
bun run extract -- --concurrency 4
```

`extract-credits-llm.ts` skips rows that already have a non-empty `ocr_extract_model` unless `--force` is passed, and supports `--max-seconds <N>` for bounded runs.[^extract-script]

## 4. Export Delta or Full Enriched Sheet

```bash
# Delta sheet (only incremental rows, API-diffed rows, or OCR-extracted rows)
bun run export -- --only-changed --prefix kopis_musical_delta

# Full enriched standalone workbook
bun run export -- --prefix kopis_musical_enriched
```

Both commands write a new CSV (UTF-8 BOM) and XLSX sheet without modifying the original snapshot workbook.[^export-script]

## 5. Build, Search, and Export the Actor List

```bash
bun run build-actors
bun run search-actors prepare --provider <account> --names <name,name> --file <batch.json>
# A lane started with `yskit dispatch` reads the batch and writes <results.json>.
bun run search-actors import --provider <account> --model <model> --batch <batch.json> --file <results.json>
bun run export-actors --template <names.xlsx> --out <result.xlsx>
```

`build-actors` first replaces titles and casts that contain U+FFFD with the current KOPIS values, so it needs `KOPIS_API_KEY` only when such rows exist. `export-actors` copies the workbook given with `--template`, keeps its rows, and adds the KOPIS-listed names it lacks. People who share a name share a row; the role column lists each work and role so a person can tell them apart. `prepare` skips names that the provider already searched. `import` saves valid results and exits nonzero when any result is missing or malformed.[^search-actors]

## 6. Pre-Commit Verification

```bash
bun run typecheck && bun test
```

[^agents-guide]: Repository Agent Guide (`/AGENTS.md`)
[^pkg-json]: Package Scripts Manifest (`/package.json`)
[^env-example]: Environment Configuration Example (`/.env.example`)
[^extract-script]: LLM Credit Extraction Runner (`/scripts/extract-credits-llm.ts`)
[^export-script]: CSV and XLSX Exporter (`/scripts/export-dataset.ts`)
[^search-actors]: Actor Search Batch Script (`/scripts/search-actors.ts`)
