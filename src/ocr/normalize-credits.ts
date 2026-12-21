export interface RawLlmCredits {
  ocr_creator: string;
  ocr_crew: string;
  ocr_cast: string;
  ocr_organizer: string;
}

const ROLE_TYPO_MAP: [RegExp, string][] = [
  [/조영\s*디자인/g, "조명디자인"],
  [/음항\s*디자인/g, "음향디자인"],
  [/음향니자[가-힣]*/g, "음향디자인"],
  [/무대감을/g, "무대감독"],
  [/무대\s+디자인/g, "무대디자인"],
  [/조명\s+디자인/g, "조명디자인"],
  [/음향\s+디자인/g, "음향디자인"],
  [/의상\s+디자인/g, "의상디자인"],
  [/분장\s+디자인/g, "분장디자인"],
  [/소품\s+디자인/g, "소품디자인"],
  [/영상\s+디자인/g, "영상디자인"],
  [/^주회$/g, "주최"],
  [/^대본\.\s*작사$/g, "대본/작사"],
  [/^작사\.\s*연출$/g, "작사/연출"],
  [/^안무\.\s*움직임연출$/g, "안무/움직임연출"],
];

const CREATOR_ROLE_RE =
  /^(?:원작|극본|극작|작가|대본|각색|윤색|작사|작곡|편곡|작|Book|Lyrics|Music|Composer|Writer)(?:[·/,\s]+(?:원작|극본|극작|작가|대본|각색|윤색|작사|작곡|편곡|작|Book|Lyrics|Music))*$/i;

const CREW_ROLE_RE =
  /^(?:총?연출|연출|조연출|협력연출|움직임연출|총괄프로듀서|프로듀서|총괄기획|예술감독|총감독|음악감독|지휘|반주|안무|무술|무술감독|무대|조명|음향|영상|의상|분장|소품|드라마터그|촬영|PD|Director)/i;

function isNoneValue(s: string): boolean {
  const t = s.replace(/\s+/g, " ").trim();
  return !t || /^(없음|-|null|none|n\/a|해당없음|해당\s*없음|정보\s*없음)$/i.test(t);
}

export function fixKoreanNameSpacing(token: string): string {
  const t = token.replace(/\s+/g, " ").trim();
  // Tighten 2-3 char Hangul personal names broken by poster tracking (e.g., "박 유 덕", "남 경주", "신승 윤")
  if (
    /^[가-힣]\s[가-힣]\s[가-힣]$/.test(t) ||
    /^[가-힣]\s[가-힣]{2}$/.test(t) ||
    /^[가-힣]{2}\s[가-힣]$/.test(t) ||
    /^[가-힣]\s[가-힣]$/.test(t)
  ) {
    return t.replace(/\s+/g, "");
  }
  return t;
}

function normalizeRoleLabel(role: string): string {
  let r = role.replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of ROLE_TYPO_MAP) {
    r = r.replace(pattern, replacement);
  }
  return r.trim();
}

function splitEntries(raw: string): string[] {
  if (isNoneValue(raw)) return [];
  return raw
    .split(",")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0 && !isNoneValue(s));
}

function normalizeEntry(entry: string): { role: string | null; value: string; formatted: string } {
  const colonIdx = entry.indexOf(":");
  if (colonIdx > 0) {
    const role = normalizeRoleLabel(entry.slice(0, colonIdx));
    const valPart = entry.slice(colonIdx + 1).trim();
    const fixedVal = valPart
      .split("/")
      .map((v) => fixKoreanNameSpacing(v))
      .join("/");
    return { role, value: fixedVal, formatted: fixedVal ? `${role}:${fixedVal}` : role };
  }
  const fixed = fixKoreanNameSpacing(entry);
  return { role: null, value: fixed, formatted: fixed };
}

function dedupeJoin(items: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const key = item.replace(/\s+/g, "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.length > 0 ? out.join(", ") : "없음";
}

export function normalizeLlmCredits(raw: RawLlmCredits): RawLlmCredits {
  const creators: string[] = [];
  const crews: string[] = [];

  for (const entry of splitEntries(raw.ocr_creator)) {
    const parsed = normalizeEntry(entry);
    if (parsed.role && CREW_ROLE_RE.test(parsed.role) && !CREATOR_ROLE_RE.test(parsed.role)) {
      crews.push(parsed.formatted);
    } else {
      creators.push(parsed.formatted);
    }
  }

  for (const entry of splitEntries(raw.ocr_crew)) {
    const parsed = normalizeEntry(entry);
    if (parsed.role && CREATOR_ROLE_RE.test(parsed.role)) {
      creators.push(parsed.formatted);
    } else {
      crews.push(parsed.formatted);
    }
  }

  const casts = splitEntries(raw.ocr_cast).map((e) => normalizeEntry(e).formatted);
  const organizers = splitEntries(raw.ocr_organizer).map((e) => normalizeEntry(e).formatted);

  return {
    ocr_creator: dedupeJoin(creators),
    ocr_crew: dedupeJoin(crews),
    ocr_cast: dedupeJoin(casts),
    ocr_organizer: dedupeJoin(organizers),
  };
}
