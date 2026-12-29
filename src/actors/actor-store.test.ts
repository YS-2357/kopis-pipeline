import { expect, test } from "bun:test";
import { openStore } from "../data/store";
import { loadActorWorks, rebuildActorCredits, saveActorSearch, searchedNames } from "./actor-store";

test("rebuilding credits is idempotent, stays in scope and keeps search results", () => {
  const db = openStore(":memory:");
  const add = db.query(
    `INSERT INTO performances (mt20Id, title, "공연기간", "출연진", ocr_cast, Criteria, row_source) VALUES (?, ?, ?, ?, ?, ?, 'snapshot')`,
  );
  add.run("PF1", "가상극 [서울]", "2020.01.01 ~ 2020.01.02", "홍길동 등", "왕자:홍길동, 마녀:박새별", "included_original");
  add.run("PF2", "가상극 [부산]", "2021.01.01 ~ 2021.01.02", "홍길동", "없음", "included_original");
  add.run("PF3", "제외극", "2021.01.01", "김제외", "없음", "excluded_preschool");

  rebuildActorCredits(db);
  saveActorSearch(db, "홍길동", "codex", "m", { verdict: "unknown", persons: [] });
  const credits = () => db.query("SELECT * FROM actor_credits ORDER BY name, mt20Id, source").all();
  const first = credits();
  rebuildActorCredits(db);

  expect(credits()).toEqual(first);
  expect(first).toHaveLength(4);
  expect(loadActorWorks(db).get("홍길동")).toEqual([{ id: "PF1", title: "가상극", years: "2020, 2021", roles: "왕자" }]);
  expect(loadActorWorks(db).has("김제외")).toBe(false);
  expect(searchedNames(db, "codex")).toEqual(new Set(["홍길동"]));
  expect(searchedNames(db, "claude").size).toBe(0);
  db.close();
});
