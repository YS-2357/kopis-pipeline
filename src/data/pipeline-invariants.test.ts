import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "./store";
import { isSynopsisTargetRow, SYNOPSIS_TARGET_WHERE_SQL } from "./synopsis-target";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("openStore legacy row_source migration", () => {
  test("migrates legacy snapshot_20260523 and incremental_api rows on open", () => {
    const dir = mkdtempSync(join(tmpdir(), "kopis-store-test-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "test.sqlite");

    const db1 = openStore(dbPath);
    db1.run("INSERT INTO performances (mt20Id, row_source) VALUES ('PF1', 'snapshot_20260523')");
    db1.run("INSERT INTO performances (mt20Id, row_source) VALUES ('PF2', 'incremental_api')");
    db1.close();

    const db2 = openStore(dbPath);
    const rows = db2
      .query("SELECT mt20Id, row_source FROM performances ORDER BY mt20Id")
      .all() as { mt20Id: string; row_source: string }[];
    db2.close();

    expect(rows).toEqual([
      { mt20Id: "PF1", row_source: "snapshot" },
      { mt20Id: "PF2", row_source: "incremental" },
    ]);
  });

  test("synopsis target SQL filter matches isSynopsisTargetRow including included_origianl typo", () => {
    const dir = mkdtempSync(join(tmpdir(), "kopis-synopsis-filter-"));
    tempDirs.push(dir);
    const db = openStore(join(dir, "test.sqlite"));

    const fixtures = [
      { id: "PF1", criteria: "included_original", src: "snapshot", expected: true },
      { id: "PF2", criteria: "included_origianl", src: "snapshot", expected: true },
      { id: "PF3", criteria: "excluded_original_duplicate", src: "snapshot", expected: true },
      { id: "PF4", criteria: "excluded_licensed", src: "snapshot", expected: true },
      { id: "PF5", criteria: "", src: "snapshot", expected: true },
      { id: "PF6", criteria: "excluded_preschool", src: "incremental", expected: true },
      { id: "PF7", criteria: "excluded_preschool", src: "snapshot", expected: false },
      { id: "PF8", criteria: "excluded_licensed_duplicate", src: "snapshot", expected: false },
    ];
    for (const f of fixtures) {
      db.run(
        "INSERT INTO performances (mt20Id, Criteria, row_source, ocr_creator) VALUES (?, ?, ?, ?)",
        [f.id, f.criteria, f.src, "작가:원본"],
      );
      expect(isSynopsisTargetRow({ Criteria: f.criteria, row_source: f.src })).toBe(f.expected);
    }

    const matched = (
      db
        .query(`SELECT mt20Id FROM performances WHERE ${SYNOPSIS_TARGET_WHERE_SQL} ORDER BY mt20Id`)
        .all() as { mt20Id: string }[]
    ).map((r) => r.mt20Id);
    expect(matched).toEqual(["PF1", "PF2", "PF3", "PF4", "PF5", "PF6"]);

    db.run(
      "UPDATE performances SET ocr_synopsis = ?, ocr_synopsis_model = ? WHERE mt20Id = ?",
      ["시놉시스:테스트 원문", "vlm:luna:gpt-6-luna", "PF1"],
    );
    const pf1 = db
      .query("SELECT ocr_creator, ocr_synopsis, ocr_synopsis_model FROM performances WHERE mt20Id = 'PF1'")
      .get() as { ocr_creator: string; ocr_synopsis: string; ocr_synopsis_model: string };
    expect(pf1).toEqual({
      ocr_creator: "작가:원본",
      ocr_synopsis: "시놉시스:테스트 원문",
      ocr_synopsis_model: "vlm:luna:gpt-6-luna",
    });
    db.close();
  });
});
