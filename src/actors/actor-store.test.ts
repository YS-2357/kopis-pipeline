import { expect, test } from "bun:test";
import { openStore } from "../data/store";
import { appendWorks, findPersonByRole, damagedPerformanceIds, loadActorPersons, loadActorWorks, loadUnassignedWorks, rebuildActorCredits } from "./actor-store";

test("rebuilding credits is idempotent, stays in scope and keeps known persons", () => {
  const db = openStore(":memory:");
  const add = db.query(
    `INSERT INTO performances (mt20Id, title, "공연기간", "출연진", ocr_cast, Criteria, row_source) VALUES (?, ?, ?, ?, ?, ?, 'snapshot')`,
  );
  add.run("PF1", "가상극 [서울]", "2020.01.01 ~ 2020.01.02", "홍길동 등", "왕자:홍길동, 마녀:박새별", "included_original");
  add.run("PF2", "가상극 [부산]", "2021.01.01 ~ 2021.01.02", "홍길동", "없음", "included_original");
  add.run("PF4", "다른극", "2022.01.01", "홍길동", "없음", "included_original");
  add.run("PF3", "제외극", "2021.01.01", "김제외", "없음", "excluded_preschool");

  rebuildActorCredits(db);
  db.run("INSERT INTO actor_persons VALUES ('홍길동', '1', 'PF1'), ('홍길동', '2', 'PF2')");
  const credits = () => db.query("SELECT * FROM actor_credits ORDER BY name, mt20Id, source").all();
  const first = credits();
  rebuildActorCredits(db);

  expect(credits()).toEqual(first);
  expect(first).toHaveLength(5);
  const other = { id: "PF4", title: "다른극", years: "2022", roles: "" };
  expect(loadActorWorks(db).get("홍길동")).toEqual([{ id: "PF1", title: "가상극", years: "2020, 2021", roles: "왕자" }, other]);
  expect(Array.from(loadUnassignedWorks(db))).toEqual([["홍길동", [other]]]);
  expect(loadActorWorks(db).has("김제외")).toBe(false);
  expect(loadActorPersons(db).get("홍길동")).toEqual([
    [{ id: "PF1", title: "가상극", years: "2020", roles: "왕자" }],
    [{ id: "PF2", title: "가상극", years: "2021", roles: "" }],
  ]);
  db.close();
});

test("credits skip casts without actors, split joined names and unify spacing; damaged rows are listed", () => {
  const db = openStore(":memory:");
  const add = db.query(
    `INSERT INTO performances (mt20Id, "출연진", ocr_cast, Criteria, row_source) VALUES (?, ?, ?, 'included_original', 'snapshot')`,
  );
  add.run("PF265491", "제이 개츠비", "없음");
  add.run("PF1", "홍길동 박새별, 리 스미스", "홍길동, 박새별");
  add.run("PF2", "리스미스, 홍\uFFFD동", "없음");

  db.run("INSERT INTO performances (mt20Id, title, Criteria, row_source) VALUES ('PF3', '가상\uFFFD', 'included_original', 'snapshot')");

  rebuildActorCredits(db);

  const names = db.query("SELECT DISTINCT name FROM actor_credits WHERE source = 'kopis' ORDER BY name").all() as { name: string }[];
  expect(names.map((r) => r.name)).toEqual(["리 스미스", "박새별", "홍\uFFFD동", "홍길동"].sort());
  expect(damagedPerformanceIds(db)).toEqual(["PF2", "PF3"]);
  db.close();
});

test("corrections fix a name and its role in one performance only", () => {
  const db = openStore(":memory:");
  const add = db.query(
    `INSERT INTO performances (mt20Id, title, "출연진", ocr_cast, Criteria, row_source) VALUES (?, ?, ?, ?, 'included_original', 'snapshot')`,
  );
  add.run("PF1", "가상극", "홍길둥", "왕쟈:홍길동");
  add.run("PF2", "다른극", "홍길둥", "없음");
  db.run("INSERT INTO actor_corrections VALUES ('PF1', '홍길둥', '홍길동', '왕자')");

  rebuildActorCredits(db);

  const works = loadActorWorks(db);
  expect(works.get("홍길동")!.map((w) => [w.title, w.roles])).toEqual([["가상극", "왕자"]]);
  expect(works.get("홍길둥")!.map((w) => w.title)).toEqual(["다른극"]);
  db.close();
});

test("appendWorks keeps the workbook text and adds each missing work once", () => {
  const works = [{ id: "1", title: "영웅", years: "", roles: "안중근" }, { id: "2", title: "빨래", years: "", roles: "" }];
  const merged = appendWorks("Domi (도미)", works);
  expect(merged).toBe("Domi (도미) ; 영웅 (안중근) ; 빨래");
  expect(appendWorks(merged, works)).toBe(merged);
  expect(appendWorks("", works)).toBe("영웅 (안중근) ; 빨래");
});

test("findPersonByRole needs exactly one person with the role", () => {
  const ivan = [{ id: "1", title: "브라더스 까라마조프", years: "", roles: "이반, 드미트리" }];
  const other = [{ id: "2", title: "꾿빠이, 이상", years: "", roles: "김환기" }];
  expect(findPersonByRole("Ivan Karamazov (이반)", [other, ivan])).toBe(ivan);
  expect(findPersonByRole("Ivan Karamazov (이반)", [ivan, [...ivan]])).toBeUndefined();
  expect(findPersonByRole("K", [other, ivan])).toBeUndefined();
});
