export const SYNOPSIS_CANONICAL_LABELS = [
  "시놉시스",
  "줄거리",
  "작품소개",
  "작품배경",
  "기획의도",
  "캐릭터소개",
  "관전포인트",
  "원작소개",
  "넘버소개",
  "단체소개",
  "창작진소개",
  "홍보문구",
] as const;

export type SynopsisCanonicalLabel = (typeof SYNOPSIS_CANONICAL_LABELS)[number];

const CANONICAL_SET = new Set<string>(SYNOPSIS_CANONICAL_LABELS);

const LABEL_ALIAS_MAP: [RegExp, SynopsisCanonicalLabel][] = [
  [/^(?:시놉시스|시놉|로그라인|synopsis|story|스토리|스토리라인|logline)$/i, "시놉시스"],
  [/^(?:줄거리|줄거리소개|이야기|내용|내용소개|공연줄거리|작품줄거리|plot|summary)$/i, "줄거리"],
  [
    /^(?:작품\s*소개|공연\s*소개|뮤지컬\s*소개|작품\s*개요|공연\s*개요|작품\s*설명|작품\s*주제|참여작\s*소개|소개글?|about|introduction|intro|overview)$/i,
    "작품소개",
  ],
  [
    /^(?:작품\s*배경|역사적?\s*배경|시대적?\s*배경|배경\s*설명|배경\s*소개|연혁|공연\s*연혁|해외\s*연혁|히스토리|작품\s*제작\s*과정\s*히스토리|background|history)$/i,
    "작품배경",
  ],
  [
    /^(?:기획\s*의도|연출\s*의도|제작\s*의도|창작\s*의도|작가\s*의도|기획\s*배경|기획의도|제작\s*노트|연출\s*노트|작가\s*노트|창작\s*노트|작가의\s*글|작가의\s*말|연출의\s*글|연출의\s*말|연출의\s*변|인사말|인사말씀|인사드리는\s*글|모시는\s*글|미리\s*전하는\s*말씀)$/i,
    "기획의도",
  ],
  [/^(?:캐릭터\s*소개|등장인물(?:\s*소개)?|인물\s*소개|배역\s*소개|인물\s*관계도|character(?:s)?)$/i, "캐릭터소개"],
  [
    /^(?:관전\s*포인트|체크\s*포인트|매력\s*포인트|관람\s*포인트|포인트|공연\s*특징|작품\s*특징|이런\s*분께\s*추천(?:합니다)?|추천\s*대상|check\s*point|point(?:s)?)$/i,
    "관전포인트",
  ],
  [/^(?:원작\s*소개|원작자\s*소개|원작|원작\s*정보|original\s*work)$/i, "원작소개"],
  [
    /^(?:넘버\s*소개|넘버\s*리스트|뮤지컬\s*넘버|넘버|넘버\s*가사|가사|송\s*리스트|트랙\s*리스트|music\s*number(?:s)?|number(?:s)?|setlist)$/i,
    "넘버소개",
  ],
  [
    /^(?:단체\s*소개|제작\s*단체\s*소개|극단\s*소개|제작사\s*소개|컴퍼니\s*소개|예술단\s*소개|극단\s*연혁|단체\s*연혁|주요\s*약력)$/i,
    "단체소개",
  ],
  [
    /^(?:창작진\s*소개|작가\s*소개|작곡가\s*소개|연출\s*소개|예술감독\s*소개|음악감독\s*소개|크리에이티브\s*팀(?:\s*소개)?|창작자\s*소개)$/i,
    "창작진소개",
  ],
  [
    /^(?:홍보\s*문구|홍보글?|홍보\s*카피|카피|태그라인|슬로건|헤드라인|추천사|축하의\s*글|축사|리뷰|언론\s*평|공연\s*리뷰|관객\s*리뷰|관객\s*후기|관람\s*후기|공연\s*후기|실관람\s*후기|수상\s*내역|흥행\s*기록|promo|copy|tagline|review)$/i,
    "홍보문구",
  ],
];

export interface RawSynopsisEntry {
  label: string;
  text: string;
}

export interface NormalizedSynopsisResult {
  ocr_synopsis: string;
  entries: RawSynopsisEntry[];
  discoveredLabels: string[];
}

function isNoneValue(s: string): boolean {
  const t = s.replace(/\s+/g, " ").trim();
  return !t || /^(없음|-|null|none|n\/a|해당\s*없음|정보\s*없음|미표기|확인\s*불가)$/i.test(t);
}

const PLACEHOLDER_TEXT_RE = /^(?:원문|내용|텍스트|시놉시스\s*내용|포스터\s*원문|없음|미표기|확인\s*불가)$/i;
const PLACEHOLDER_LABEL_RE = /^(?:라벨|항목|분류|구분|label|category|none|null|없음)$/i;

export function normalizeSynopsisLabel(rawLabel: string): { label: string; isCanonical: boolean } {
  const cleaned = rawLabel
    .replace(/：/g, ":")
    .replace(/^[\[\(【<•·\-*\s]+|[\]\)】>:\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || PLACEHOLDER_LABEL_RE.test(cleaned)) {
    return { label: "작품소개", isCanonical: true };
  }

  for (const [pattern, canonical] of LABEL_ALIAS_MAP) {
    if (pattern.test(cleaned)) {
      return { label: canonical, isCanonical: true };
    }
  }

  const compact = cleaned.replace(/\s+/g, "");
  if (CANONICAL_SET.has(compact)) {
    return { label: compact, isCanonical: true };
  }

  return { label: compact, isCanonical: false };
}

function cleanText(rawText: string): string {
  return rawText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function dedupeKey(s: string): string {
  return s.replace(/[\s\p{P}]+/gu, "").toLowerCase();
}

export function normalizeSynopsisEntries(
  rawEntries: RawSynopsisEntry[],
  extraNewLabels: string[] = [],
): NormalizedSynopsisResult {
  const entries: RawSynopsisEntry[] = [];
  const seenText = new Set<string>();
  const discovered = new Set<string>();

  for (const raw of rawEntries) {
    if (!raw || typeof raw.text !== "string") continue;
    const text = cleanText(raw.text);
    if (isNoneValue(text) || PLACEHOLDER_TEXT_RE.test(text)) continue;

    const { label, isCanonical } = normalizeSynopsisLabel(typeof raw.label === "string" ? raw.label : "");
    const key = `${label}::${dedupeKey(text)}`;
    if (!dedupeKey(text) || seenText.has(key)) continue;
    seenText.add(key);

    entries.push({ label, text });
    if (!isCanonical) {
      discovered.add(label);
    }
  }

  for (const extra of extraNewLabels) {
    if (typeof extra !== "string" || !extra.trim()) continue;
    const { label, isCanonical } = normalizeSynopsisLabel(extra);
    if (!isCanonical && label) {
      discovered.add(label);
    }
  }

  const ocr_synopsis =
    entries.length > 0 ? entries.map((e) => `${e.label}:${e.text}`).join("\n") : "없음";

  return {
    ocr_synopsis,
    entries,
    discoveredLabels: Array.from(discovered),
  };
}

export function renormalizeSynopsisText(formatted: string): NormalizedSynopsisResult {
  if (!formatted || isNoneValue(formatted)) {
    return { ocr_synopsis: "없음", entries: [], discoveredLabels: [] };
  }
  const rawEntries: RawSynopsisEntry[] = [];
  for (const line of formatted.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx > 0) {
      rawEntries.push({
        label: trimmed.slice(0, colonIdx),
        text: trimmed.slice(colonIdx + 1),
      });
    } else {
      rawEntries.push({ label: "작품소개", text: trimmed });
    }
  }
  return normalizeSynopsisEntries(rawEntries);
}

export function buildSynopsisPromptRules(): string {
  return [
    "Extract Korean musical synopsis and descriptive text strictly from the poster/detail image(s) and the provided Apple Vision OCR text.",
    "Do NOT summarize, paraphrase, translate, or invent from outside knowledge. Copy the wording from the poster as verbatim as possible.",
    "Recall-first: if a descriptive block is ambiguous, INCLUDE it rather than dropping it.",
    `Canonical labels (use these whenever applicable): ${SYNOPSIS_CANONICAL_LABELS.join(", ")}.`,
    "- 시놉시스 / 줄거리: plot, synopsis, story narrative.",
    "- 작품소개: show overview, concept, intro text.",
    "- 작품배경: historical, folkloric, cultural, or setting background.",
    "- 기획의도: artistic/production/director intent.",
    "- 캐릭터소개: character descriptions/bios (NOT bare cast lists).",
    "- 관전포인트: viewing highlights / check points / target audience recommendations.",
    "- 원작소개: original work / original author description (원작소개, 원작자소개).",
    "- 넘버소개: musical number list / song list.",
    "- 단체소개: theater company / production troupe description.",
    "- 창작진소개: writer/composer/director/creative team bio or profile.",
    "- 홍보문구: promotional taglines, catchphrases, press/audience review quotes, awards/box-office hype. Always separate promotional copy with label 홍보문구.",
    "- If the poster has another clear descriptive section heading not covered above (e.g. 에피소드, 공연장면), use that concise Korean heading as label AND also list it in new_labels.",
    "STRICTLY EXCLUDE: cast/crew/creator/organizer credits, performance dates/times, venue/address, ticket prices, discounts, booking instructions, audience etiquette/notices, phone numbers/SNS handles.",
    "Return an empty entries array [] if the poster has no synopsis/intro/promotional description at all.",
  ].join("\n");
}
