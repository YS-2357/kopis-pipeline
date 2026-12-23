---
type: Reference
title: OCR, LLM, and VLM Architecture Decisions (ADR Summary)
description: Architecture decision records summarizing the OCR engine benchmark, local Gemma4 concurrency tuning, 3-provider VLM fallback, full-coverage OCR policy, and final 21,919-row run metrics.
tags: [kopis, adr, ocr, llm, vlm, benchmark]
generated:
  by: "antigravity/gemini-neon"
  at: "2026-12-22T12:35:00Z"
sources:
  - id: vision-ocr
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/ocr/apple-vision.ts
    title: Apple Vision OCR Wrapper
  - id: extract-llm
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/ocr/extract-llm.ts
    title: Ollama Gemma4 Credit Extractor
  - id: vlm-fallback
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/vlm-fallback.ts
    title: 3-Provider VLM Fallback Runner
  - id: normalize-credits
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/ocr/normalize-credits.ts
    title: Deterministic Credit Normalizer
  - id: store-ts
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/data/store.ts
    title: SQLite Checkpoint Store
  - id: vlm-providers
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/ocr/vlm-providers.ts
    title: Shared Multi-Provider VLM Runner
  - id: normalize-synopsis
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/ocr/normalize-synopsis.ts
    title: Synopsis Taxonomy and Deterministic Normalizer
  - id: synopsis-target
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/src/data/synopsis-target.ts
    title: Synopsis Target Criteria Filter
  - id: extract-synopsis-vlm
    resource: https://github.com/YS-2357/kopis-pipeline/blob/main/scripts/extract-synopsis-vlm.ts
    title: VLM Synopsis Extraction Runner
---

이 문서는 초기 벤치마크 스크립트, 40건 E2E 샘플 산출물, 실행 로그를 정리하면서 남긴 핵심 아키텍처 결정(ADR)과 최종 전수 실행 실측 요약입니다. 전체 구조는 [Pipeline Architecture](../references/pipeline-architecture.md)를 참조합니다.

## ADR-001: OCR 엔진 선정 (Apple Vision 채택, PaddleOCR 폐기)

- **배경**: KOPIS 포스터·상세이미지(`styurl`) ~50,000장을 로컬 맥미니에서 처리할 OCR 엔진을 선정하기 위해 동일 20장 표본 벤치마크를 수행했습니다.
- **실측 비교**:
  - **Apple Vision** (세로 타일링): 20장 / 에러 0 / 총 29.36초 (평균 1,128ms/장, 평균 신뢰도 0.73, 52k장 추정 16.3시간).[^vision-ocr]
  - **PaddleOCR**: 20장 / 에러 0 / 총 183.09초 (평균 6,167ms/장, 52k장 추정 89.1시간, 약 5.5배 느림 및 한글 오인식 증가).
- **결정**: macOS 네이티브 Apple Vision을 단일 OCR 엔진으로 채택하고, PaddleOCR 래퍼·벤치마크·미리보기 스크립트를 저장소에서 제거했습니다.[^vision-ocr]

## ADR-002: 로컬 Gemma4 병렬 추출 + 저신뢰 3사 VLM 폴백 하이브리드

- **배경**: Apple Vision OCR 원문에서 4개 크레딧 컬럼(`창작자`, `제작진`, `출연진`, `주최·주관·기획·제작`)을 구조화하되, 한자 `役`이나 초장체 한글 폰트로 신뢰도가 낮은 ~5.4% 구간(`ocr_confidence < 0.60` 또는 `NULL`)의 오독을 보정해야 했습니다.
- **실측 비교 (Apple M6 12코어 / 24GB RAM, `gemma4:e4b-it-q4_K_M`)**:
  - `concurrency=1`: 5,037ms/건 → `concurrency=2`: 2,490ms/건 → `concurrency=4`: 2,106ms/건 (실배치 평균 2,846ms/건, GPU 메모리 대역폭 포화 구간).[^extract-llm]
- **결정**:
  1. 전체 데이터는 로컬 Ollama Gemma4(`--concurrency 4`)로 추출하고, 결정적 후처리(`normalizeLlmCredits`)로 역할 재배치·띄어쓰기·플레이스홀더·날짜 접두를 정제합니다.[^extract-llm] [^normalize-credits]
  2. 저신뢰 구간(`ocr_confidence < 0.60` 또는 `NULL`)은 `scripts/vlm-fallback.ts`로 3개 프로바이더 최저티어 VLM(`gpt-6-luna`, `haiku`, `gemini-helium-low`)에 이미지를 직접 전달해 보정하고 SQLite에 반영합니다.[^vlm-fallback]

## ADR-003: 전수 OCR 정책 및 증분 뮤지컬(`GGGA`) 기본값

- **배경**: 초기 구현은 원본 엑셀에 5개 크레딧 컬럼이 모두 기입된 184건을 OCR에서 스킵했으나, 원본 필드가 `"홍길동 등"`으로 축약되거나 배역명이 누락된 사례가 다수 확인되었습니다(실측: 원본 `출연진`이 이미 있던 7,710건 중 5,698건, 73.9%가 포스터 OCR로 더 상세히 보강됨).
- **결정**:
  1. `seedSnapshotRows`와 `sync-kopis.ts`에서 메타데이터 기반 스킵을 제거하고 모든 공연을 `ocr_status = 'pending'`으로 적재합니다.[^store-ts]
  2. 증분 수집 기본 장르는 뮤지컬(`--genre GGGA`)로 고정합니다.

## 최종 전수 실행 실측 (2026-12-22)

임시 실행 로그(`pipeline-existing.log`, `vlm-fallback.log`, `ocr-184.log`) 삭제 전 확정된 최종 DB 지표입니다.

| 구분 | 전체 | API 변경 | OCR 완료 | 스킵 | 에러 | Gemma 추출 | 3사 VLM 보정 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `snapshot` | 21,764 | 6,447 | 21,764 | 0 | 0 | 20,588 | 1,176 |
| `incremental` (`GGGA`) | 155 | 0 | 155 | 0 | 0 | 150 | 5 |
| **합계** | **21,919** | **6,447** | **21,919** | **0** | **0** | **20,738** | **1,181** |

- 전수 불변식 검증(21,919건): 미추출 0건, 플레이스홀더 누출 0건, 끝 콜론 0건.
- 3사 VLM 폴백 영구 실패 0건 (`vlm-fallback-results.jsonl` 1,181건 전원 SQLite 반영 완료).[^vlm-fallback]

## ADR-004: 다중 프로바이더 VLM 시놉시스 추출 및 단일 소유자 런너

- **배경**: 선별 대상 공연(`Criteria` 지정 라벨 + 미분류 공백 + 증분 행, 총 4,929건)에 대해 포스터·상세이미지의 시놉시스·작품소개·홍보문구를 원문 그대로 보존하면서 유형별로 구별해 단일 컬럼(`ocr_synopsis`)에 적재할 필요가 있었습니다.
- **결정**:
  1. **단일 원천 필터 (`synopsis-target.ts`)**: 추출 스크립트와 내보내기 스크립트(`export-dataset.ts --only-synopsis-target`)가 동일한 `SYNOPSIS_TARGET_WHERE_SQL`을 참조해 대상 4,929건(원본 시트 오타 라벨 `included_origianl` 54건 포함)의 불일치를 차단합니다.[^synopsis-target]
  2. **구조화 JSON 스키마 + 결정적 정규화 (`normalize-synopsis.ts`)**: 각 VLM은 자유 문자열 대신 `{ entries: [{ label, text }], new_labels: string[] }` 구조화 JSON을 반환하고, 결정적 정규화기가 12개 표준 라벨(`시놉시스`, `줄거리`, `작품소개`, `작품배경`, `기획의도`, `캐릭터소개`, `관전포인트`, `원작소개`, `넘버소개`, `단체소개`, `창작진소개`, `홍보문구`)로 별칭을 통합한 뒤 `라벨:원문` 줄바꿈 형식으로 출력합니다. 리포트(`--report`)와 DB 반영(`--apply`) 모두 동일한 `renormalizeSynopsisText`를 통과하며, `--apply`는 기존 크레딧 컬럼을 수정하지 않고 `ocr_synopsis`, `ocr_synopsis_model`만 갱신합니다.[^normalize-synopsis] [^extract-synopsis-vlm] [^store-ts]
  3. **다중 프로바이더 단일 소유자 런너 (`vlm-providers.ts`)**: `vlm-fallback.ts`와 `extract-synopsis-vlm.ts`가 공유하는 프로바이더 레지스트리(`luna`, `haiku`, `helium`, `sonnet`), 이미지 다운로드, CLI 호출, 작업 훔치기(work-stealing) 큐(`inFlight > 0` 종료 대기 및 5연속 오류 자동 일시정지)를 단일 모듈로 통합했습니다.[^vlm-providers]

### 시놉시스 전수 실행 실측 (4,929건)

| 프로바이더 (모델) | 처리 건수 | 비율 | 평균 지연 |
|---|---:|---:|---:|
| `luna` (`gpt-6-luna`) | 2,104 | 42.7% | 31.9s |
| `helium` (`gemini-helium-low`) | 2,093 | 42.5% | 31.5s |
| `haiku` (`haiku`) | 619 | 12.6% | 23.9s |
| `sonnet` (`claude-sonnet-5-5-low`) | 113 | 2.3% | 18.8s |
| **합계** | **4,929** | **100.0%** | **영구 실패 0건** |

- **추출 커버리지**: 유효 추출 4,589건(93.1%), `"없음"` 340건(6.9%), 기존 21,919건 크레딧 컬럼 무변경.
- **표준 라벨 수렴도**: 12개 표준 라벨이 전체 추출 항목 18,539건 중 18,457건(99.6%) 커버 (`홍보문구` 7,290, `시놉시스` 3,298, `작품소개` 2,793, `캐릭터소개` 2,026 등).[^extract-synopsis-vlm]

[^vision-ocr]: Apple Vision OCR Wrapper (`/src/ocr/apple-vision.ts`)
[^extract-llm]: Ollama Gemma4 Credit Extractor (`/src/ocr/extract-llm.ts`)
[^vlm-fallback]: 3-Provider VLM Fallback Runner (`/scripts/vlm-fallback.ts`)
[^normalize-credits]: Deterministic Credit Normalizer (`/src/ocr/normalize-credits.ts`)
[^store-ts]: SQLite Checkpoint Store (`/src/data/store.ts`)
[^vlm-providers]: Shared Multi-Provider VLM Runner (`/src/ocr/vlm-providers.ts`)
[^normalize-synopsis]: Synopsis Taxonomy and Deterministic Normalizer (`/src/ocr/normalize-synopsis.ts`)
[^synopsis-target]: Synopsis Target Criteria Filter (`/src/data/synopsis-target.ts`)
[^extract-synopsis-vlm]: VLM Synopsis Extraction Runner (`/scripts/extract-synopsis-vlm.ts`)
