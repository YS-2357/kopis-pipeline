---
type: SQLite Table
title: Performances SQLite Store
description: SQLite checkpoint schema for snapshot performances, incremental API additions, and per-image OCR records.
resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/data/store.ts
tags: [kopis, sqlite, schema, checkpoint]
generated:
  by: "antigravity/gemini-neon"
  at: "2026-12-21T12:06:00Z"
sources:
  - id: store-module
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/data/store.ts
    title: SQLite Checkpoint Store Module
  - id: snapshot-module
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/data/snapshot.ts
    title: Snapshot XLSX Reader Module
  - id: actor-store
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/actors/actor-store.ts
    title: Actor Store Module
---

The local SQLite database (`KOPIS_DB_PATH`, default `data/work/kopis.sqlite`, WAL journal mode) stores one row per KOPIS performance (`mt20Id`) in `performances` and one row per processed image (`(mt20Id, url)`) in `ocr_images`.[^store-module] Opening the store via `openStore` automatically migrates legacy `row_source` values (`snapshot_20260523` to `snapshot`, `incremental_api` to `incremental`).[^store-module]

Snapshot seeding uses `readSnapshot`, which reads `KOPIS_SNAPSHOT_SHEET` when set, or auto-detects the single worksheet containing `mt20Id` (narrowing by `Criteria` when multiple `mt20Id` sheets exist, and failing loudly if still ambiguous).[^snapshot-module] Rows missing any of `창작자`, `출연진`, `제작진`, `주최·주관`, or `기획·제작` are seeded with `ocr_status = 'pending'`; complete rows are seeded as `skipped`.[^snapshot-module] [^store-module]

# Schema

## `performances`

| Column | Type | Meaning |
|---|---|---|
| `mt20Id` | `TEXT PRIMARY KEY` | KOPIS performance identifier.[^store-module] |
| `url` .. `Criteria` | `TEXT` | 18 original snapshot columns preserved from the input workbook (`ORIGINAL_COLUMNS`).[^snapshot-module] |
| `row_source` | `TEXT` | Origin of the row: `snapshot` or `incremental`.[^store-module] |
| `api_updated_at` | `TEXT` | KOPIS `updatedate` timestamp or `NOT_FOUND`.[^store-module] |
| `api_diff_fields` | `TEXT` | Comma-separated fields changed relative to the snapshot (`title`, `공연기간`, `관람연령`, `티켓가격`).[^store-module] |
| `needs_review` | `INTEGER` | `1` for non-musical incremental rows flagged for review, `0` otherwise.[^store-module] |
| `api_synced_at` | `TEXT` | ISO timestamp when KOPIS detail sync completed (`NULL` while pending).[^store-module] |
| `poster_url`, `styurls_json` | `TEXT` | Representative poster URL and JSON array of detail image URLs.[^store-module] |
| `ocr_status` | `TEXT` | `pending`, `skipped`, `done`, or `error`.[^store-module] |
| `ocr_creator`, `ocr_crew`, `ocr_cast`, `ocr_organizer` | `TEXT` | Structured credits extracted by Ollama and normalized.[^store-module] |
| `ocr_confidence` | `REAL` | Mean Apple Vision confidence across images for the performance.[^store-module] |
| `ocr_engine`, `ocr_extract_model` | `TEXT` | OCR engine tag and model tag used for credit extraction.[^store-module] |
| `ocr_synopsis`, `ocr_synopsis_model` | `TEXT` | Label-prefixed verbatim synopsis/descriptive text (`라벨:원문` lines or `없음`) and VLM model tag for synopsis target rows.[^store-module] |

## `ocr_images`

| Column | Type | Meaning |
|---|---|---|
| `mt20Id`, `url` | `TEXT` (`PRIMARY KEY`) | Performance ID and image source URL.[^store-module] |
| `kind` | `TEXT` | `poster` or `styurl`.[^store-module] |
| `sha256` | `TEXT` | SHA-256 digest of the downloaded image bytes.[^store-module] |
| `ocr_text` | `TEXT` | Raw recognized text returned by Apple Vision.[^store-module] |
| `avg_confidence` | `REAL` | Per-image mean confidence.[^store-module] |
| `elapsed_ms` | `INTEGER` | OCR duration in milliseconds.[^store-module] |
| `error` | `TEXT` | Per-image error message when recognition failed (`NULL` on success).[^store-module] |
| `created_at` | `TEXT` | ISO timestamp of OCR completion.[^store-module] |

## `actor_credits`

Derived rows; `scripts/build-actors.ts` rebuilds the whole table.[^actor-store]

| Column | Type | Meaning |
|---|---|---|
| `name`, `mt20Id`, `source` | `TEXT` (`PRIMARY KEY`) | Actor name, performance ID, and origin: `kopis` (`출연진`) or `poster` (`ocr_cast`).[^store-module] |
| `role` | `TEXT` | Comma-separated roles from the poster; empty for `kopis`.[^actor-store] |

## `actor_corrections`

Corrections for one performance. `rebuildActorCredits` applies them.[^actor-store]

| Column | Type | Meaning |
|---|---|---|
| `mt20Id`, `name` | `TEXT` (`PRIMARY KEY`) | Performance ID and the name as KOPIS spells it.[^store-module] |
| `corrected_name` | `TEXT` | Correct name; equal to `name` when only the role changes.[^store-module] |
| `role` | `TEXT` | Correct role; empty keeps the poster role.[^store-module] |

## `actor_persons`

Performances of each known person, only for names that several people share. Rebuilding `actor_credits` does not change it.[^actor-store]

| Column | Type | Meaning |
|---|---|---|
| `name`, `mt20Id` | `TEXT` (`PRIMARY KEY`) | Shared actor name and performance ID.[^store-module] |
| `person` | `TEXT` | Identifier that separates the people who share the name.[^store-module] |

[^store-module]: SQLite Checkpoint Store Module (`/src/data/store.ts`)
[^snapshot-module]: Snapshot XLSX Reader Module (`/src/data/snapshot.ts`)
[^actor-store]: Actor Store Module (`/src/actors/actor-store.ts`)
