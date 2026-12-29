# Repository Agent Guide

## Runtime & Verification

- Write new code in TypeScript and run it with Bun.
- Run `bun run typecheck && bun test` before committing.

## Single-Owner Contracts

- Repository code does not call model CLIs for new work; run it through `yskit dispatch`. `src/ocr/vlm-providers.ts` serves only `scripts/vlm-fallback.ts` and `scripts/extract-synopsis-vlm.ts`.
- Cast-string parsing into actor names lives only in `src/actors/actor-names.ts`, and actor search validation only in `src/actors/actor-search.ts` (enforced by the tests beside them).
- CSV and XLSX writing lives only in `src/data/table-file.ts`.
- Synopsis target `Criteria` filtering lives only in `src/data/synopsis-target.ts` (enforced by `src/data/pipeline-invariants.test.ts`).
- Synopsis label taxonomy, alias mapping, and `라벨:원문` formatting live only in `src/ocr/normalize-synopsis.ts` (enforced by `src/ocr/normalize-synopsis.test.ts`).

## Security & API Limits

- Read `KOPIS_API_KEY` from `.env` (Bun auto-loads `.env`). Never print, log, or commit the key or any request URL containing `service=`.
- Respect KOPIS Open API rate limit (hard limit 20 req/s per IP; default throttle `KOPIS_MIN_INTERVAL_MS=100`, i.e., 10 req/s). Run one KOPIS process per IP.
- Keep this public repo free of personal paths, Google Drive folder IDs, or private datasets; pass input paths via CLI flags or `.env`.

## Documentation & Comments

- Author and maintain all repository documentation in Open Knowledge Format (OKF) v0.3 (YAML frontmatter + structured sections; validate conformance when adding or editing docs).
- Keep decision records, issue numbers, and retired work names out of code and test comments; state only present-tense invariants or constraints.

## Communication

- Keep chat replies terse and conclusion-first (caveman style); keep persisted repository docs in normal prose.
