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

  test("drops role:없음 entries, collapses X:X cast, dedupes bare actors, splits compound roles, fixes 디자이네", () => {
    const out = normalizeLlmCredits({
      ocr_creator: "작사:박수경",
      ocr_crew:
        "총괄프로듀서:엄윤기, 작, 연출:조재국, 연출:없음, 무대감독:-, 영상디자이네:황권순",
      ocr_cast:
        "세종:정상윤, 정상윤, 박유덕, 태종:남경주, 남경주, 양녕:최성욱, 장영실:최성욱, 이찬호:이찬호, 이찬호",
      ocr_organizer: "주최:대진대학교, 주관:없음, 기획:없음, 제작:Hiculture, 후원:없음",
    });

    expect(out.ocr_creator).toBe("작사:박수경, 작:조재국");
    expect(out.ocr_crew).toBe("총괄프로듀서:엄윤기, 연출:조재국, 영상디자인:황권순");
    expect(out.ocr_cast).toBe(
      "세종:정상윤, 박유덕, 태종:남경주, 양녕:최성욱, 장영실:최성욱, 이찬호",
    );
    expect(out.ocr_organizer).toBe("주최:대진대학교, 제작:Hiculture");
  });

  test("splits mixed creator/crew slash roles, reclassifies extra crew roles, and tightens names before parentheses", () => {
    const out = normalizeLlmCredits({
      ocr_creator: "작/연출:강봉훈, 작곡/음악감독:리카C, 제작감독:김완식, 포스터디자인:POONGKYUNG",
      ocr_crew: "작곡/편곡:오승현, 안무/움직임연출:홍충민",
      ocr_cast: "안토니오:윤 성 규(한강), 바울:이 대 열 (골든차일드), 바울:김 재 한 (오메가엑스)",
      ocr_organizer: "없음",
    });

    expect(out.ocr_creator).toBe("작:강봉훈, 작곡:리카C, 작곡/편곡:오승현");
    expect(out.ocr_crew).toBe(
      "연출:강봉훈, 음악감독:리카C, 제작감독:김완식, 포스터디자인:POONGKYUNG, 안무/움직임연출:홍충민",
    );
    expect(out.ocr_cast).toBe("안토니오:윤성규(한강), 바울:이대열(골든차일드), 바울:김재한(오메가엑스)");
  });

  test("handles fullwidth colons, bare role+none, slash/paren cast dedupe, and never mistakes names for roles", () => {
    const out = normalizeLlmCredits({
      ocr_creator: "무대현, 조명희, 작곡:김",
      ocr_crew: "작, 연출:없음, 조명희, 연출:김은영, 연출：없음",
      ocr_cast: "세종:정상윤/박유덕, 정상윤, 박유덕, 태종:남경주(그룹), 남경주, 이찬호：이찬호",
      ocr_organizer: "후원：없음, 주최:예술경영지원센터",
    });

    expect(out.ocr_creator).toBe("무대현, 조명희, 작곡:김");
    expect(out.ocr_crew).toBe("조명희, 연출:김은영");
    expect(out.ocr_cast).toBe("세종:정상윤/박유덕, 태종:남경주(그룹), 이찬호");
    expect(out.ocr_organizer).toBe("주최:예술경영지원센터");
  });

  test("strips leaked prompt placeholders like 배역명:배우명 and 배역명:고유진", () => {
    const out = normalizeLlmCredits({
      ocr_creator: "역할:이름, 극본:김선미",
      ocr_crew: "없음",
      ocr_cast: "배역명:고유진, 배역명:배우명, 배우명:이상현, 12월25일:최세란, 12/26(금):김철수, 배역:박한근, 세종:정상윤",
      ocr_organizer: "없음",
    });

    expect(out.ocr_creator).toBe("극본:김선미");
    expect(out.ocr_cast).toBe("고유진, 이상현, 최세란, 김철수, 박한근, 세종:정상윤");
  });

  test("handles spaced/bullet/glued compound roles, flipped name:role in creator/crew, spaced role keys, and long synopsis cast roles", () => {
    const out = normalizeLlmCredits({
      ocr_creator:
        "작가:국민성, 공동연출:장경섭, 협력 연출:정혜진, 각색연출:박한열, 각색 및 프로듀서:조윤진, 작• 연출:서승현, 김태훈:작/연출",
      ocr_crew: "김민정:연출, 음 향:김철수, 변곡:오승현",
      ocr_cast:
        "석 대:홍길동, 미군 부대 근처에서 자라 영어를 할 줄 알아 유엔군으로 차출되어 간다:배지은",
      ocr_organizer: "없음",
    });

    expect(out.ocr_creator).toBe(
      "작가:국민성, 각색:박한열, 각색:조윤진, 작:서승현, 작:김태훈, 편곡:오승현",
    );
    expect(out.ocr_crew).toBe(
      "공동연출:장경섭, 협력연출:정혜진, 연출:박한열, 프로듀서:조윤진, 연출:서승현, 연출:김태훈, 연출:김민정, 음향:김철수",
    );
    expect(out.ocr_cast).toBe("석대:홍길동, 배지은");
  });

  test("handles 배역명 없음, 작극 typo, 구성/연출, 의상/소품디자인, and trailing colons", () => {
    const out = normalizeLlmCredits({
      ocr_creator: "작극:전상헌, 구성/연출:김철수, 의상/소품디자인:이영희",
      ocr_crew: "연출:",
      ocr_cast: "MILK:배역명 없음, MC보이:, 세종:정상윤",
      ocr_organizer: "없음",
    });

    expect(out.ocr_creator).toBe("작곡:전상헌, 구성:김철수");
    expect(out.ocr_crew).toBe("연출:김철수, 의상/소품디자인:이영희");
    expect(out.ocr_cast).toBe("MC보이, 세종:정상윤");
  });

  test("reroutes unambiguous crew/band roles out of cast into crew and strips leading OCR noise", () => {
    const out = normalizeLlmCredits({
      ocr_creator: "없음",
      ocr_crew: "없음",
      ocr_cast: "칼라스:정하은, 안무감독:안선영, 피아노:김유경, 신타이저:황경아, 홍보팀:함희경",
      ocr_organizer: "주최:% 유성군, 주관:홍성군",
    });

    expect(out.ocr_cast).toBe("칼라스:정하은");
    expect(out.ocr_crew).toBe("안무감독:안선영, 피아노:김유경, 신디사이저:황경아, 홍보팀:함희경");
    expect(out.ocr_organizer).toBe("주최:유성군, 주관:홍성군");
  });

  test("strips 배우명 미표기/확인 불가 placeholders and trailing colons on cast values", () => {
    const out = normalizeLlmCredits({
      ocr_creator: "없음",
      ocr_crew: "없음",
      ocr_cast: "덕지:배우명 미표기, 엘사:배우명 확인 불가, 건들보이:MC보이:, 1뭉치:망치:",
      ocr_organizer: "없음",
    });

    expect(out.ocr_cast).toBe("건들보이:MC보이, 1뭉치:망치");
  });
});
