import { describe, expect, test } from "bun:test";
import {
  normalizeSynopsisEntries,
  normalizeSynopsisLabel,
  renormalizeSynopsisText,
} from "./normalize-synopsis";

describe("normalizeSynopsisEntries", () => {
  test("maps English/spaced aliases to canonical labels and formats as label:text lines", () => {
    const res = normalizeSynopsisEntries([
      { label: "SYNOPSIS", text: "어느 겨울밤,\n두 사람이 만난다." },
      { label: "작품 소개", text: "1920년대 경성을 배경으로 한 창작 뮤지컬." },
      { label: "홍보 카피", text: "전석 매진 신화! 놓치면 후회할 감동!" },
    ]);

    expect(res.ocr_synopsis).toBe(
      [
        "시놉시스:어느 겨울밤, 두 사람이 만난다.",
        "작품소개:1920년대 경성을 배경으로 한 창작 뮤지컬.",
        "홍보문구:전석 매진 신화! 놓치면 후회할 감동!",
      ].join("\n"),
    );
    expect(res.discoveredLabels).toEqual([]);
  });

  test("strips placeholders, empty entries, and duplicates; returns 없음 when nothing survives", () => {
    const empty = normalizeSynopsisEntries([
      { label: "시놉시스", text: "없음" },
      { label: "작품소개", text: "미표기" },
      { label: "홍보문구", text: "  -  " },
    ]);
    expect(empty.ocr_synopsis).toBe("없음");
    expect(empty.entries).toEqual([]);

    const deduped = normalizeSynopsisEntries([
      { label: "줄거리", text: "주인공이 모험을 떠난다." },
      { label: "줄거리", text: "주인공이  모험을 떠난다!" },
    ]);
    expect(deduped.ocr_synopsis).toBe("줄거리:주인공이 모험을 떠난다.");
  });

  test("preserves newly discovered non-canonical labels and maps promoted aliases", () => {
    const res = normalizeSynopsisEntries(
      [
        { label: "체크포인트", text: "라이브 오케스트라와 화려한 군무" },
        { label: "이런분께추천합니다", text: "직장인 공감 뮤지컬을 찾는 관객" },
        { label: "원작자 소개", text: "이근미 소설가" },
        { label: "넘버 리스트", text: "01 Overture" },
        { label: "제작단체소개", text: "아트컴퍼니 해랑" },
        { label: "역사적 배경", text: "강릉 답교놀이 유래" },
        { label: "공연장면", text: "1막 오프닝 군무" },
      ],
      ["에피소드", "SYNOPSIS"],
    );

    expect(res.ocr_synopsis).toBe(
      [
        "관전포인트:라이브 오케스트라와 화려한 군무",
        "관전포인트:직장인 공감 뮤지컬을 찾는 관객",
        "원작소개:이근미 소설가",
        "넘버소개:01 Overture",
        "단체소개:아트컴퍼니 해랑",
        "작품배경:강릉 답교놀이 유래",
        "공연장면:1막 오프닝 군무",
      ].join("\n"),
    );
    expect(res.discoveredLabels).toEqual(["공연장면", "에피소드"]);
  });

  test("renormalizeSynopsisText upgrades older label aliases cleanly", () => {
    const upgraded = renormalizeSynopsisText(
      [
        "체크포인트:포인트 내용",
        "공연특징:특징 내용",
        "원작자소개:작가 설명",
        "제작단체소개:극단 설명",
        "극단연혁:2015년 창단",
        "주요약력:대상 수상",
        "제작노트:창작 의도 설명",
        "작가소개:김작가 프로필",
        "크리에이티브팀:연출·작곡 소개",
        "축하의글:개막을 축하합니다",
        "관람후기:최고의 뮤지컬",
      ].join("\n"),
    );
    expect(upgraded.ocr_synopsis).toBe(
      [
        "관전포인트:포인트 내용",
        "관전포인트:특징 내용",
        "원작소개:작가 설명",
        "단체소개:극단 설명",
        "단체소개:2015년 창단",
        "단체소개:대상 수상",
        "기획의도:창작 의도 설명",
        "창작진소개:김작가 프로필",
        "창작진소개:연출·작곡 소개",
        "홍보문구:개막을 축하합니다",
        "홍보문구:최고의 뮤지컬",
      ].join("\n"),
    );
    expect(upgraded.discoveredLabels).toEqual([]);
  });

  test("normalizes bracketed/colon-padded labels safely", () => {
    expect(normalizeSynopsisLabel("[기획 의도]:")).toEqual({
      label: "기획의도",
      isCanonical: true,
    });
    expect(normalizeSynopsisLabel("라벨")).toEqual({
      label: "작품소개",
      isCanonical: true,
    });
  });
});
