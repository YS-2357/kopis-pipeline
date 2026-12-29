import { describe, expect, test } from "bun:test";
import { hasNameIssue, isPlainKoreanName, parseKopisCast, parsePosterCast } from "./actor-names";

const known = new Set(["홍길동", "김가나", "이다라"]);

describe("parseKopisCast", () => {
  test("drops truncation suffixes, blanks and missing-value markers", () => {
    expect(parseKopisCast("홍길동, 김가나, 이다라 등", known)).toEqual(["홍길동", "김가나", "이다라"]);
    expect(parseKopisCast("홍길동, 김가나 외", known)).toEqual(["홍길동", "김가나"]);
    expect(parseKopisCast("홍길동, 등", known)).toEqual(["홍길동"]);
    expect(parseKopisCast("해당정보 없음", known)).toEqual([]);
  });

  test("splits joined names only when every part is a known name", () => {
    expect(parseKopisCast("홍길동 김가나, 이다라.홍길동", known)).toEqual(["홍길동", "김가나", "이다라"]);
    expect(parseKopisCast("존 아이젠, U. Je", known)).toEqual(["존 아이젠", "U. Je"]);
  });

  test("tightens spaced Korean names", () => {
    expect(parseKopisCast("홍 길동", known)).toEqual(["홍길동"]);
  });
});

describe("parsePosterCast", () => {
  test("reads role:name and flips name:role when only the left side is a known name", () => {
    expect(parsePosterCast("왕자:홍길동, 김가나:마녀", known)).toEqual([
      { name: "홍길동", role: "왕자" },
      { name: "김가나", role: "마녀" },
    ]);
  });

  test("splits shared roles, strips notes and skips entries without letters", () => {
    expect(parsePosterCast("왕자:홍길동(더블)/박새별, 82:10, 이다라", known)).toEqual([
      { name: "홍길동", role: "왕자" },
      { name: "박새별", role: "왕자" },
      { name: "이다라", role: "" },
    ]);
    expect(parsePosterCast("없음", known)).toEqual([]);
  });
});

test("name shape checks separate plain Korean names from damaged ones", () => {
  expect(isPlainKoreanName("홍길동")).toBe(true);
  expect(isPlainKoreanName("존 아이젠")).toBe(false);
  expect(hasNameIssue("홍\uFFFD동")).toBe(true);
  expect(hasNameIssue("존 아이젠")).toBe(false);
});
