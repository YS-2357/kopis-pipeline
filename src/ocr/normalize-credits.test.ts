import { describe, expect, test } from "bun:test";
import { fixKoreanNameSpacing, normalizeLlmCredits } from "./normalize-credits";

describe("normalizeLlmCredits", () => {
  test("reclassifies creator roles out of crew and crew roles out of creator", () => {
    const out = normalizeLlmCredits({
      ocr_creator: "극본:김선미, 연출:김은영",
      ocr_crew: "총괄프로듀서:엄윤기, 작가:박수경, 작곡/편곡:오승현, 조영디자인:박성의, 무대감을:서용석",
      ocr_cast: "세종:정상윤, 박 유 덕, 남 경주, 신승 윤, 신승윤",
      ocr_organizer: "주회:엠스테이지, 제작:필그림",
    });

    expect(out.ocr_creator).toBe("극본:김선미, 작가:박수경, 작곡/편곡:오승현");
    expect(out.ocr_crew).toBe("연출:김은영, 총괄프로듀서:엄윤기, 조명디자인:박성의, 무대감독:서용석");
    expect(out.ocr_cast).toBe("세종:정상윤, 박유덕, 남경주, 신승윤");
    expect(out.ocr_organizer).toBe("주최:엠스테이지, 제작:필그림");
  });

  test("preserves multi-word phrases and returns 없음 when empty", () => {
    expect(fixKoreanNameSpacing("박 유 덕")).toBe("박유덕");
    expect(fixKoreanNameSpacing("국립박물관문화재단")).toBe("국립박물관문화재단");
    expect(
      normalizeLlmCredits({
        ocr_creator: "",
        ocr_crew: "없음",
        ocr_cast: "null",
        ocr_organizer: "-",
      }),
    ).toEqual({
      ocr_creator: "없음",
      ocr_crew: "없음",
      ocr_cast: "없음",
      ocr_organizer: "없음",
    });
  });
});
