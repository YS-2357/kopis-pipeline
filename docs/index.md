---
okf_version: "0.3"
title: KOPIS Pipeline Knowledge Bundle
description: Technical reference, SQLite schema, and operating playbook for the kopis-pipeline KOPIS API, Apple Vision OCR, and Ollama Gemma4 credit-extraction workflow.
---

# KOPIS Pipeline Knowledge Bundle

## References

* [Pipeline Architecture](references/pipeline-architecture.md) - End-to-end architecture, throttling, retry, and credit-normalization contracts for the four-stage KOPIS enrichment pipeline.

## Tables

* [Performances SQLite Store](tables/performances.md) - SQLite checkpoint schema for snapshot performances, incremental API additions, and per-image OCR records.

## Playbooks

* [Run and Audit Playbook](playbooks/run-and-audit.md) - Operating procedure for running incremental sync, local OCR, LLM extraction, delta export, and verification checks safely.
