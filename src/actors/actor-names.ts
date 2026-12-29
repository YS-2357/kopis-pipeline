import { fixKoreanNameSpacing } from "../ocr/normalize-credits";

export interface PosterCredit {
  name: string;
  role: string;
}

const MISSING_RE = /^(?:없음|해당정보\s*없음|-)?$/;
const TRUNCATION_SUFFIX_RE = /\s+(?:등|외)$/;
const HANGUL_OR_LATIN_RE = /[가-힣A-Za-z]/;

export function isPlainKoreanName(name: string): boolean {
  return /^[가-힣]{2,4}$/.test(name);
}

/** U+FFFD marks characters already lost in the source text. */
export function hasNameIssue(name: string): boolean {
  return name.includes("\uFFFD");
}

function splitJoinedNames(token: string, knownNames: ReadonlySet<string>): string[] {
  // Foreign names also contain spaces and dots, so split only when every part is a known name.
  const parts = token.split(/[\s.]+/).filter(Boolean);
  if (parts.length > 1 && parts.every((p) => knownNames.has(p))) return parts;
  return [fixKoreanNameSpacing(token)];
}

export function parseKopisCast(raw: string, knownNames: ReadonlySet<string> = new Set()): string[] {
  if (MISSING_RE.test(raw.trim())) return [];
  const names = raw
    .split(",")
    .map((t) => t.replace(/\s+/g, " ").trim().replace(TRUNCATION_SUFFIX_RE, ""))
    .filter((t) => t !== "" && t !== "등" && t !== "외" && !MISSING_RE.test(t))
    .flatMap((t) => splitJoinedNames(t, knownNames));
  return Array.from(new Set(names));
}

export function parsePosterCast(raw: string, knownNames: ReadonlySet<string>): PosterCredit[] {
  if (MISSING_RE.test(raw.trim())) return [];
  const credits: PosterCredit[] = [];
  for (const entry of raw.split(",")) {
    const colon = entry.indexOf(":");
    let role = colon > 0 ? entry.slice(0, colon).trim() : "";
    let value = entry.slice(colon > 0 ? colon + 1 : 0).trim();
    // Some poster rows hold "name:role"; the KOPIS name list shows which side is the person.
    if (knownNames.has(role) && !knownNames.has(value)) [role, value] = [value, role];
    for (const part of value.split(/[/&]/)) {
      const name = fixKoreanNameSpacing(part.replace(/\([^)]*\)?/g, ""));
      if (HANGUL_OR_LATIN_RE.test(name) && !MISSING_RE.test(name)) credits.push({ name, role });
    }
  }
  return credits;
}
