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
  - id: vlm-fallback
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/vlm-fallback.ts
    title: VLM Credit Fallback Runner
  - id: synopsis-vlm
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/extract-synopsis-vlm.ts
    title: VLM Synopsis Extraction Runner
  - id: build-actors
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/build-actors.ts
    title: Actor Credit Builder
  - id: export-actors
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/export-actors.ts
    title: Actor Workbook Exporter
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

## 4. Correct Low-Confidence Credits and Extract Synopses

```bash
bun run vlm-fallback
bun run vlm-fallback --apply
bun run synopsis-vlm
bun run synopsis-vlm --apply
```

Each first command calls the provider CLIs and spends account usage; `--apply` only writes saved results to SQLite.[^vlm-fallback] [^synopsis-vlm] Keep the `.jsonl` result files, because both scripts use them to skip finished performances.

## 5. Export Delta or Full Enriched Sheet

```bash
# Delta sheet (only incremental rows, API-diffed rows, or OCR-extracted rows)
bun run export -- --only-changed --prefix kopis_musical_delta

# Full enriched standalone workbook
bun run export -- --prefix kopis_musical_enriched
```

Both commands write a new CSV (UTF-8 BOM) and XLSX sheet without modifying the original snapshot workbook.[^export-script]

## 6. Build and Export the Actor List

```bash
bun run build-actors
bun run export-actors --template <names.xlsx> --out <result.xlsx>
```

`build-actors` first replaces titles and casts that contain U+FFFD with the current KOPIS values, so it needs `KOPIS_API_KEY` only when such rows exist.[^build-actors] `export-actors` copies the workbook given with `--template`, keeps its rows, appends each actor's missing works to `배역(참고)`, and adds the KOPIS-listed names it lacks. Use the latest workbook as the template; works that it already holds are not added again. A name in `actor_persons` gets one row per person with that person's known works. An existing row of such a name takes works only when a role in it identifies the person. Works that match no person go into one extra row with a note to check them. Every other shared name stays in one row. `--notes` takes a JSON object of name to note and fills empty `Notes` cells.[^export-actors]

## 7. Pre-Commit Verification

```bash
bun run typecheck && bun test
```

[^agents-guide]: Repository Agent Guide (`/AGENTS.md`)
[^pkg-json]: Package Scripts Manifest (`/package.json`)
[^env-example]: Environment Configuration Example (`/.env.example`)
[^extract-script]: LLM Credit Extraction Runner (`/scripts/extract-credits-llm.ts`)
[^export-script]: CSV and XLSX Exporter (`/scripts/export-dataset.ts`)
[^vlm-fallback]: VLM Credit Fallback Runner (`/scripts/vlm-fallback.ts`)
[^synopsis-vlm]: VLM Synopsis Extraction Runner (`/scripts/extract-synopsis-vlm.ts`)
[^build-actors]: Actor Credit Builder (`/scripts/build-actors.ts`)
[^export-actors]: Actor Workbook Exporter (`/scripts/export-actors.ts`)
