import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "./store";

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
});
