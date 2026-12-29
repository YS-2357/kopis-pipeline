---
type: Reference
title: kopis-pipeline
description: KOPIS Open API 증분 수집, macOS Apple Vision 세로 타일링 OCR, 로컬 Gemma4 E4B 크레딧 구조화 및 CSV/XLSX 내보내기 파이프라인.
tags: [kopis, pipeline, ocr, llm]
---

# kopis-pipeline

KOPIS(공연예술통합전산망) Open API 기반 공연 데이터 증분 수집, 로컬 포스터/상세이미지 OCR(macOS Apple Vision 세로 타일링), 로컬 LLM(Ollama Gemma4 E4B) 크레딧 구조화 및 CSV/XLSX 내보내기 파이프라인.

> 출처 : (재)예술경영지원센터 공연예술통합전산망, www.kopis.or.kr

## 요구 환경

- **Bun** 1.3+ (TypeScript 실행, `bun:sqlite` 내장)
- **macOS + `swiftc`** (Apple Vision `VNRecognizeTextRequest` 세로 타일링 OCR)
- **Ollama** (로컬 구조화 추출, 기본 모델 `gemma4:e4b-it-q4_K_M`)
- **`codex`, `claude`, `agy` CLI** (저신뢰 크레딧 보정과 시놉시스 추출 단계에서만 사용)

## 설정

```bash
cp .env.example .env
# .env에 KOPIS_API_KEY 및 KOPIS_SNAPSHOT_XLSX 경로 입력
bun install
```

## 파이프라인 구조

```text
src/
  kopis/client.ts            # KOPIS Open API XML 클라이언트 (10 req/s 스로틀)
  data/snapshot.ts           # 스냅샷 XLSX 스트리밍 리더 (mt20Id 헤더 시트 자동 탐색)
  data/store.ts              # bun:sqlite 체크포인트 저장소
  data/table-file.ts         # CSV(UTF-8 BOM)·XLSX 쓰기
  actors/actor-names.ts      # 출연진 문자열 → 배우 이름·배역 분리
  actors/actor-store.ts      # 배우 테이블 읽기·쓰기
  ocr/apple-vision.ts        # macOS Apple Vision 세로 타일링 OCR 래퍼
  ocr/extract-llm.ts         # Ollama Gemma4 E4B JSON Schema 구조화 추출
  ocr/normalize-credits.ts   # 역할 오타·인명 자간·창작자/제작진 경계 정규화
scripts/
  sync-kopis.ts              # 1) 기존 스냅샷 변경 확인 + 스냅샷 이후 뮤지컬(GGGA) 증분
  run-ocr.ts                 # 2) 전수 포스터·상세이미지 OCR (임시 이미지 즉시 삭제)
  extract-credits-llm.ts     # 3) SQLite OCR 원문 → 4개 크레딧 컬럼 구조화
  vlm-fallback.ts            # 4) 저신뢰 OCR 행 3사 VLM 직접 보정 및 SQLite 반영
  extract-synopsis-vlm.ts    # 5) 대상 공연 시놉시스·소개 문구 추출 및 SQLite 반영
  export-dataset.ts          # 6) 원본 미변경 · 신규 시트 CSV(UTF-8 BOM) + XLSX 내보내기
  build-actors.ts            # 배우 명단 테이블 재생성
  export-actors.ts           # 배우 이름 통합문서에 빠진 배우와 출연작 추가
  verify-diff.ts             # 두 CSV 간 mt20Id 기준 diff 리포트
```

## 실행 예시

```bash
# 1. 기존 행 변경 확인 + 스냅샷 이후 신규 뮤지컬(GGGA) 증분 (체크포인트 재개 가능)
bun run sync -- --xlsx /path/to/snapshot.xlsx

# 2. 로컬 Apple Vision OCR (4워커)
bun run ocr -- --concurrency 4

# 3. 로컬 Gemma4 E4B로 창작자/제작진/출연진/주최·주관 4컬럼 구조화
bun run extract

# 4. 저신뢰 OCR 행 보정과 시놉시스 추출 (결과 파일 생성 후 --apply로 SQLite 반영)
bun run vlm-fallback && bun run vlm-fallback --apply
bun run synopsis-vlm && bun run synopsis-vlm --apply

# 5. 새 시트 CSV + XLSX 내보내기 (증분·변경분만 출력 시 --only-changed 추가)
bun run export -- --prefix kopis_musical_enriched

# 6. 두 CSV 결과 비교
bun run verify-diff -- --old old.csv --new new.csv
```

## 검증

```bash
bun run typecheck
bun test
```
