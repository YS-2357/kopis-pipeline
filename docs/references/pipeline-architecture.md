---
type: Reference
title: Pipeline Architecture
description: End-to-end architecture, throttling, retry, and normalization contracts for the KOPIS enrichment pipeline.
tags: [kopis, pipeline, ocr, llm, architecture]
generated:
  by: "antigravity/gemini-neon"
  at: "2026-12-21T12:06:00Z"
sources:
  - id: kopis-client
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/kopis/client.ts
    title: KOPIS Open API XML Client
  - id: sync-script
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/sync-kopis.ts
    title: KOPIS Sync Script
  - id: ocr-script
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/run-ocr.ts
    title: Apple Vision OCR Runner
  - id: extract-llm
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/ocr/extract-llm.ts
    title: Ollama Gemma4 Credit Extractor
  - id: normalize-credits
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/ocr/normalize-credits.ts
    title: Deterministic Credit Normalizer
  - id: export-script
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/export-dataset.ts
    title: CSV and XLSX Exporter
  - id: vlm-fallback
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/vlm-fallback.ts
    title: VLM Credit Fallback Runner
  - id: synopsis-vlm
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/extract-synopsis-vlm.ts
    title: VLM Synopsis Extraction Runner
  - id: synopsis-target
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/data/synopsis-target.ts
    title: Synopsis Target Filter
  - id: vlm-providers
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/ocr/vlm-providers.ts
    title: Shared Provider Runner
  - id: actor-store
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/actors/actor-store.ts
    title: Actor Store Module
---

`kopis-pipeline` enriches KOPIS performance records across six resumable stages backed by a local SQLite checkpoint store. See [Performances SQLite Store](../tables/performances.md) for table definitions and [Run and Audit Playbook](../playbooks/run-and-audit.md) for operating commands.

## Stage 1: KOPIS Sync

`scripts/sync-kopis.ts` seeds snapshot rows from an input XLSX workbook via `readSnapshot`, checks existing snapshot rows against KOPIS `/pblprfr/{mt20Id}`, and collects post-snapshot incremental records across 31-day windows.[^sync-script]

`KopisClient` enforces a default minimum request interval of 100 ms (10 req/s, half of the KOPIS 20 req/s per-IP hard limit), applies a configurable `AbortSignal.timeout` (default 15,000 ms), and retries transient network errors, HTTP 400, HTTP 429, HTTP 5xx, and non-XML HTTP 200 responses with backoff.[^kopis-client] When an existing snapshot row's API `updatedate` is newer than the row's `최종수정`, changed fields (`title`, `공연기간`, `관람연령`, `티켓가격`) are recorded in `api_diff_fields` and updated in SQLite.[^sync-script]

## Stage 2: Local Apple Vision OCR

`scripts/run-ocr.ts` processes rows where `api_synced_at IS NOT NULL` and `ocr_status = 'pending'` using a bounded worker pool (default concurrency 4).[^ocr-script] Downloaded poster and `styurl` images are validated for `image/*` content types, passed to macOS Apple Vision vertical-tiling OCR, and deleted immediately in a `finally` block.[^ocr-script] If every target image download fails with a network or HTTP error, the row is marked `ocr_status = 'error'` and the script exits nonzero.[^ocr-script]

## Stage 3: Local LLM Credit Extraction and Normalization

`src/ocr/extract-llm.ts` sends combined per-performance OCR text to a local Ollama endpoint (default `gemma4:e4b-it-q4_K_M`, `temperature: 0`, `think: false`, JSON Schema response format) to extract four fields: `ocr_creator`, `ocr_crew`, `ocr_cast`, and `ocr_organizer`.[^extract-llm]

`src/ocr/normalize-credits.ts` applies deterministic post-processing: normalizing fullwidth colons, fixing known OCR role typos, dropping `role:없음` entries, reattaching comma-split roles, splitting mixed creator/crew slash roles into their respective buckets, tightening spaced Hangul personal names (including before parenthetical suffixes), collapsing self-repeated `X:X` cast entries, and deduplicating bare actor names when a `role:actor` entry already exists.[^normalize-credits]

## Stage 4: VLM Credit Fallback

`scripts/vlm-fallback.ts` sends the images of low-confidence OCR rows to the provider CLIs and appends each result to `data/work/vlm-fallback-results.jsonl`; `--apply` writes the results to SQLite.[^vlm-fallback]

## Stage 5: VLM Synopsis Extraction

`scripts/extract-synopsis-vlm.ts` extracts synopsis text for the rows selected by `src/data/synopsis-target.ts`, which include every incremental row. It appends to `data/work/synopsis-vlm-results.jsonl`, and `--apply` updates only `ocr_synopsis` and `ocr_synopsis_model`.[^synopsis-vlm] [^synopsis-target]

Both VLM stages skip performances that their result file already holds, so deleting a result file repeats that work.[^vlm-fallback] [^synopsis-vlm] `src/ocr/vlm-providers.ts` owns the provider calls and the work queue.[^vlm-providers]

## Stage 6: Standalone Export

`scripts/export-dataset.ts` writes a UTF-8 with BOM CSV and a fresh XLSX workbook (default sheet name `kopis_enriched`) without modifying the source snapshot workbook; if the target XLSX path resolves to `DEFAULT_XLSX_PATH`, it aborts with an error.[^export-script] Passing `--only-changed` restricts output to rows with `row_source = 'incremental'`, non-empty `api_diff_fields`, or non-empty `ocr_extract_model`.[^export-script]

## Actor List

`scripts/build-actors.ts` derives `actor_credits` from the performances selected by `src/data/synopsis-target.ts`, and `scripts/export-actors.ts` adds the names to a workbook.[^actor-store] See [Performances SQLite Store](../tables/performances.md) for the tables.

[^kopis-client]: KOPIS Open API XML Client (`/src/kopis/client.ts`)
[^sync-script]: KOPIS Sync Script (`/scripts/sync-kopis.ts`)
[^ocr-script]: Apple Vision OCR Runner (`/scripts/run-ocr.ts`)
[^extract-llm]: Ollama Gemma4 Credit Extractor (`/src/ocr/extract-llm.ts`)
[^normalize-credits]: Deterministic Credit Normalizer (`/src/ocr/normalize-credits.ts`)
[^export-script]: CSV and XLSX Exporter (`/scripts/export-dataset.ts`)
[^vlm-fallback]: VLM Credit Fallback Runner (`/scripts/vlm-fallback.ts`)
[^synopsis-vlm]: VLM Synopsis Extraction Runner (`/scripts/extract-synopsis-vlm.ts`)
[^synopsis-target]: Synopsis Target Filter (`/src/data/synopsis-target.ts`)
[^vlm-providers]: Shared Provider Runner (`/src/ocr/vlm-providers.ts`)
[^actor-store]: Actor Store Module (`/src/actors/actor-store.ts`)
