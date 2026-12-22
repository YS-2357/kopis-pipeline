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
  [/디자이네/g, "디자인"],
  [/^변곡$/g, "편곡"],
  [/^작극$/g, "작곡"],
  [/^각색\s*연출$/g, "각색/연출"],
  [/^협력\s+연출$/g, "협력연출"],
  [/^공동\s+연출$/g, "공동연출"],
  [/^제작\s+감독$/g, "제작감독"],
  [/^주회$/g, "주최"],
  [/^신타이저$/g, "신디사이저"],
  [/^대본\.\s*작사$/g, "대본/작사"],
  [/^작사\.\s*연출$/g, "작사/연출"],
  [/^안무\.\s*움직임연출$/g, "안무/움직임연출"],
];

const CREATOR_ROLE_RE =
  /^(?:원작|극본|극작|작가|대본|구성|각색|윤색|작사|작곡|편곡|작|Book|Lyrics|Music|Composer|Writer)(?:[·/,\s]+(?:원작|극본|극작|작가|대본|구성|각색|윤색|작사|작곡|편곡|작|Book|Lyrics|Music))*$/i;

const CREW_ROLE_RE =
  /^(?:총?연출|연출|조연출|공동\s*연출|협력\s*연출|움직임연출|총괄\s*프로듀서|프로듀서|총괄기획|예술감독|총감독|제작감독|기술감독|보컬감독|음악감독|음악조감독|무대감독|무대조감독|지휘|연주|반주|피아노|바이올린|첼로|비올라|플루트|클라리넷|트럼펫|색소폰|기타|베이스|드럼|키보드|신디사이저|퍼커션|안무|안무감독|안무지도|연기지도|무술|무술감독|프로덕션무대감독|특수조명|홍보팀?|(?:무대|조명|음향|영상|의상|분장|소품)(?:\s*(?:디자인|디자이너|감독|조감독|오퍼레이터|지도))?|(?:포스터|그래픽|웹)\s*디자인(?:어)?|드라마터그|촬영|영상촬영|포토그래퍼|제작PD|컴퍼니\s*매니저|프로젝트\s*매니저|공연매니저|제작매니저|PD|Director)(?:[·/\s&]+(?:총?연출|연출|조연출|공동\s*연출|협력\s*연출|움직임연출|안무|안무조감독|음악감독|무대감독|조명|음향|영상|의상|분장|소품|(?:무대|조명|음향|영상|의상|분장|소품)\s*(?:디자인|디자이너|감독)|디자인|감독))*$/i;

// Unambiguous crew/band roles that should be rerouted out of ocr_cast into ocr_crew
const CAST_TO_CREW_ROLE_RE =
  /^(?:총?연출|연출|조연출|공동연출|협력연출|총괄프로듀서|프로듀서|예술감독|총감독|제작감독|기술감독|보컬감독|음악감독|무대감독|안무감독|지휘|연주|반주|피아노|바이올린|첼로|비올라|플루트|클라리넷|트럼펫|색소폰|기타|베이스|드럼|키보드|신디사이저|퍼커션|홍보팀|(?:무대|조명|음향|영상|의상|분장|소품|포스터|그래픽)\s*디자인(?:어)?)$/i;

function isNoneValue(s: string): boolean {
  const t = s.replace(/\s+/g, " ").trim();
  return !t || /^(없음|-|null|none|n\/a|해당없음|해당\s*없음|정보\s*없음)$/i.test(t);
}

export function fixKoreanNameSpacing(token: string): string {
  const t = token.replace(/\s+/g, " ").trim();
  // Preserve parenthetical group/stage suffix while tightening spaced Korean name before it
  const parenMatch = t.match(/^([가-힣\s]+?)\s*(\(.+\))$/);
  if (parenMatch) {
    return `${fixKoreanNameSpacing(parenMatch[1]!)}${parenMatch[2]!}`;
  }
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

function isKnownCreditRole(role: string): boolean {
  if (CREATOR_ROLE_RE.test(role) || CREW_ROLE_RE.test(role)) return true;
  if (/[/·]/.test(role)) {
    const parts = role.split(/[/·]/).map((s) => s.trim()).filter(Boolean);
    return parts.length > 0 && parts.every((p) => CREATOR_ROLE_RE.test(p) || CREW_ROLE_RE.test(p));
  }
  return false;
}

function normalizeRoleLabel(role: string): string {
  let r = role
    .replace(/\s*(?:•|및)\s*/g, "/")
    .replace(/\s+/g, " ")
    .trim();
  for (const [pattern, replacement] of ROLE_TYPO_MAP) {
    r = r.replace(pattern, replacement);
  }
  const tightened = fixKoreanNameSpacing(r);
  if (tightened !== r && isKnownCreditRole(tightened)) {
    r = tightened;
  }
  return r.trim();
}

function normKey(s: string): string {
  return s.replace(/\s+/g, "").toLowerCase();
}

function splitEntries(raw: string, expandCompoundRoles = false): string[] {
  if (isNoneValue(raw)) return [];
  const parts = raw
    .replace(/：/g, ":")
    .split(",")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0 && !isNoneValue(s));

  if (!expandCompoundRoles) return parts;

  // Reattach bare role tokens split by comma before "role:name" (e.g., "작, 연출:조재국")
  for (let i = parts.length - 2; i >= 0; i--) {
    const cur = parts[i]!;
    const next = parts[i + 1]!;
    const nextColon = next.indexOf(":");
    if (
      !cur.includes(":") &&
      nextColon > 0 &&
      (CREATOR_ROLE_RE.test(cur) || CREW_ROLE_RE.test(cur))
    ) {
      const nextVal = next.slice(nextColon + 1).trim();
      if (nextVal) {
        parts[i] = `${cur}:${nextVal}`;
      }
    }
  }
  return parts;
}

const PLACEHOLDER_ROLE_RE = /^(?:배역명|배역|역할|배우명)$/i;
const PLACEHOLDER_VALUE_RE = /^(?:배우명(?:\s*(?:없음|미표기|확인\s*불가))?|이름|배역명\s*없음|미표기|확인\s*불가)$/i;
const DATE_CAST_ROLE_RE =
  /^(?:(?:\d{4}\s*[년./-]\s*)?\d{1,2}\s*[월./-]\s*\d{1,2}\s*일?(?:\s*\([월화수목금토일]\))?|\d{1,2}시(?:\s*\d{1,2}분)?)$/;
const MAX_CAST_ROLE_LEN = 25;

function normalizeEntry(
  entry: string,
  kind: "credit" | "cast" | "org" = "credit",
): { role: string | null; value: string; formatted: string } | null {
  const colonIdx = entry.indexOf(":");
  if (colonIdx > 0) {
    let role = normalizeRoleLabel(entry.slice(0, colonIdx));
    let valPart = entry
      .slice(colonIdx + 1)
      .replace(/^[%|•·]+\s*/, "")
      .replace(/:+$/, "")
      .trim();
    if (!valPart) {
      // Bare trailing colon (e.g. "MC보이:") — keep non-role token in cast, drop empty credit role
      if (kind === "cast" && role && !PLACEHOLDER_ROLE_RE.test(role) && !isNoneValue(role)) {
        const fixed = fixKoreanNameSpacing(role);
        return { role: null, value: fixed, formatted: fixed };
      }
      return null;
    }
    if (isNoneValue(valPart) || PLACEHOLDER_VALUE_RE.test(valPart)) return null;

    // Flip inverted "person:role" entries in creator/crew (e.g., "김민정:연출", "김태훈:작/연출")
    if (kind === "credit" && !isKnownCreditRole(role)) {
      const valAsRole = normalizeRoleLabel(valPart);
      if (isKnownCreditRole(valAsRole)) {
        valPart = entry.slice(0, colonIdx).trim();
        role = valAsRole;
      }
    }

    const fixedVal = valPart
      .split("/")
      .map((v) => fixKoreanNameSpacing(v))
      .join("/");
    if (PLACEHOLDER_ROLE_RE.test(role)) {
      return { role: null, value: fixedVal, formatted: fixedVal };
    }
    if (kind === "cast") {
      const fixedRole = fixKoreanNameSpacing(role);
      if (fixedRole.length > MAX_CAST_ROLE_LEN || DATE_CAST_ROLE_RE.test(fixedRole)) {
        return { role: null, value: fixedVal, formatted: fixedVal };
      }
      return { role: fixedRole, value: fixedVal, formatted: `${fixedRole}:${fixedVal}` };
    }
    return { role, value: fixedVal, formatted: `${role}:${fixedVal}` };
  }
  const fixed = fixKoreanNameSpacing(entry);
  if (PLACEHOLDER_VALUE_RE.test(fixed)) return null;
  return { role: null, value: fixed, formatted: fixed };
}

function dedupeJoin(items: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const key = normKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.length > 0 ? out.join(", ") : "없음";
}

function routeCreatorOrCrew(
  parsed: { role: string | null; value: string; formatted: string },
  defaultBucket: "creator" | "crew",
  creators: string[],
  crews: string[],
): void {
  if (parsed.role && /[/·]/.test(parsed.role)) {
    const subRoles = parsed.role
      .split(/[/·]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const hasCreator = subRoles.some((r) => CREATOR_ROLE_RE.test(r));
    const hasCrew = subRoles.some((r) => CREW_ROLE_RE.test(r) && !CREATOR_ROLE_RE.test(r));
    if (hasCreator && hasCrew) {
      for (const r of subRoles) {
        const entry = `${r}:${parsed.value}`;
        if (CREATOR_ROLE_RE.test(r)) creators.push(entry);
        else crews.push(entry);
      }
      return;
    }
  }

  if (parsed.role && CREATOR_ROLE_RE.test(parsed.role)) {
    creators.push(parsed.formatted);
  } else if (parsed.role && CREW_ROLE_RE.test(parsed.role)) {
    crews.push(parsed.formatted);
  } else if (defaultBucket === "creator") {
    creators.push(parsed.formatted);
  } else {
    crews.push(parsed.formatted);
  }
}

export function normalizeLlmCredits(raw: RawLlmCredits): RawLlmCredits {
  const creators: string[] = [];
  const crews: string[] = [];

  for (const entry of splitEntries(raw.ocr_creator, true)) {
    const parsed = normalizeEntry(entry, "credit");
    if (!parsed) continue;
    routeCreatorOrCrew(parsed, "creator", creators, crews);
  }

  for (const entry of splitEntries(raw.ocr_crew, true)) {
    const parsed = normalizeEntry(entry, "credit");
    if (!parsed) continue;
    routeCreatorOrCrew(parsed, "crew", creators, crews);
  }

  const parsedCastsAll = splitEntries(raw.ocr_cast)
    .map((e) => normalizeEntry(e, "cast"))
    .filter((p): p is NonNullable<typeof p> => p !== null)
    .map((p) =>
      p.role && normKey(p.role) === normKey(p.value)
        ? { role: null, value: p.value, formatted: p.value }
        : p,
    );
  const parsedCasts: typeof parsedCastsAll = [];
  for (const p of parsedCastsAll) {
    if (p.role && CAST_TO_CREW_ROLE_RE.test(p.role)) {
      crews.push(p.formatted);
    } else {
      parsedCasts.push(p);
    }
  }
  const roledActors = new Set<string>();
  for (const p of parsedCasts) {
    if (p.role === null) continue;
    for (const part of p.value.split("/")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      roledActors.add(normKey(trimmed));
      const withoutParen = trimmed.replace(/\([^)]*\)/g, "").trim();
      if (withoutParen) roledActors.add(normKey(withoutParen));
    }
  }
  const casts = parsedCasts
    .filter((p) => p.role !== null || !roledActors.has(normKey(p.value)))
    .map((p) => p.formatted);

  const organizers = splitEntries(raw.ocr_organizer)
    .map((e) => normalizeEntry(e, "org"))
    .filter((p): p is NonNullable<typeof p> => p !== null)
    .map((p) => p.formatted);

  return {
    ocr_creator: dedupeJoin(creators),
    ocr_crew: dedupeJoin(crews),
    ocr_cast: dedupeJoin(casts),
    ocr_organizer: dedupeJoin(organizers),
  };
}
