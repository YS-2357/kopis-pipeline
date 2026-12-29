# Change Log

## 2026-12-29

- Added the actor list tables, per-person split, and workbook export, documented in [Performances SQLite Store](tables/performances.md) and [Run and Audit Playbook](playbooks/run-and-audit.md).
- Documented the VLM credit fallback and synopsis stages in the architecture reference and the playbook, and corrected the OCR seeding rule.
- Changed the workbook export to append missing works to existing rows and to keep works of shared names that match no person.

## 2026-12-22

- Completed full 21,919-row enrichment (`snapshot` 21,764 + `incremental` musical `GGGA` 155; 0 skipped, 0 pending, 0 errors; 20,738 Gemma4 + 1,181 3-provider VLM fallback).
- Added [OCR, LLM, and VLM Architecture Decisions](adrs/ocr-llm-vlm-decisions.md) summarizing OCR benchmark, concurrency tuning, VLM fallback, and full-run metrics.
- Removed obsolete benchmark, 40-sample preview, cross-validation, and PaddleOCR scripts; moved `vlm-fallback.ts` into `scripts/`.

## 2026-12-21

- Created initial OKF v0.3 documentation bundle under `docs/` covering pipeline architecture, SQLite checkpoint schema, and run/audit playbook.
