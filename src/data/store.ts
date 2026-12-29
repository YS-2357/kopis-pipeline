import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { SnapshotRow } from "./snapshot";

export const DEFAULT_DB_PATH = resolve(
  process.env.KOPIS_DB_PATH ?? resolve(import.meta.dir, "../../data/work/kopis.sqlite"),
);

export interface PerformanceRecord extends SnapshotRow {
  row_source: "snapshot" | "incremental";
  api_updated_at: string;
  api_diff_fields: string;
  needs_review: number;
  api_synced_at: string | null;
  poster_url: string;
  styurls_json: string;
  ocr_status: "pending" | "skipped" | "done" | "error";
  ocr_creator: string;
  ocr_crew: string;
  ocr_writer: string;
  ocr_composer: string;
  ocr_director: string;
  ocr_cast: string;
  ocr_organizer: string;
  ocr_confidence: number | null;
  ocr_engine: string;
  ocr_extract_model: string;
  ocr_synopsis: string;
  ocr_synopsis_model: string;
}

function ensureColumn(db: Database, table: string, col: string, ddl: string): void {
  const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
  }
}

export function openStore(dbPath: string = DEFAULT_DB_PATH): Database {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS performances (
      mt20Id TEXT PRIMARY KEY,
      url TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      genre_hint TEXT NOT NULL DEFAULT '',
      genre_norm TEXT NOT NULL DEFAULT '',
      is_musical TEXT NOT NULL DEFAULT '',
      "공연기간" TEXT NOT NULL DEFAULT '',
      "공연장소" TEXT NOT NULL DEFAULT '',
      "공연시간" TEXT NOT NULL DEFAULT '',
      "관람연령" TEXT NOT NULL DEFAULT '',
      "티켓가격" TEXT NOT NULL DEFAULT '',
      "출연진" TEXT NOT NULL DEFAULT '',
      "창작자" TEXT NOT NULL DEFAULT '',
      "제작진" TEXT NOT NULL DEFAULT '',
      "주최·주관" TEXT NOT NULL DEFAULT '',
      "기획·제작" TEXT NOT NULL DEFAULT '',
      "최종수정" TEXT NOT NULL DEFAULT '',
      title_normalized TEXT NOT NULL DEFAULT '',
      Criteria TEXT NOT NULL DEFAULT '',
      row_source TEXT NOT NULL,
      api_updated_at TEXT NOT NULL DEFAULT '',
      api_diff_fields TEXT NOT NULL DEFAULT '',
      needs_review INTEGER NOT NULL DEFAULT 0,
      api_synced_at TEXT,
      poster_url TEXT NOT NULL DEFAULT '',
      styurls_json TEXT NOT NULL DEFAULT '[]',
      ocr_status TEXT NOT NULL DEFAULT 'pending',
      ocr_writer TEXT NOT NULL DEFAULT '',
      ocr_composer TEXT NOT NULL DEFAULT '',
      ocr_director TEXT NOT NULL DEFAULT '',
      ocr_cast TEXT NOT NULL DEFAULT '',
      ocr_organizer TEXT NOT NULL DEFAULT '',
      ocr_confidence REAL,
      ocr_engine TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_perf_sync ON performances(row_source, api_synced_at);
    CREATE INDEX IF NOT EXISTS idx_perf_ocr ON performances(ocr_status, api_synced_at);

    CREATE TABLE IF NOT EXISTS ocr_images (
      mt20Id TEXT NOT NULL,
      kind TEXT NOT NULL,
      url TEXT NOT NULL,
      sha256 TEXT NOT NULL DEFAULT '',
      ocr_text TEXT NOT NULL DEFAULT '',
      avg_confidence REAL,
      elapsed_ms INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (mt20Id, url)
    );

    CREATE TABLE IF NOT EXISTS actor_credits (
      name TEXT NOT NULL,
      mt20Id TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('kopis', 'poster')),
      role TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (name, mt20Id, source)
    );

    CREATE TABLE IF NOT EXISTS actor_corrections (
      mt20Id TEXT NOT NULL,
      name TEXT NOT NULL,
      corrected_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (mt20Id, name)
    );

    CREATE TABLE IF NOT EXISTS actor_persons (
      name TEXT NOT NULL,
      person TEXT NOT NULL,
      mt20Id TEXT NOT NULL,
      PRIMARY KEY (name, mt20Id)
    );
  `);

  ensureColumn(db, "performances", "ocr_creator", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "performances", "ocr_crew", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "performances", "ocr_extract_model", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "performances", "ocr_synopsis", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "performances", "ocr_synopsis_model", "TEXT NOT NULL DEFAULT ''");

  // Normalize legacy date-suffixed row_source values in existing checkpoint DBs
  db.exec(`
    UPDATE performances SET row_source = 'snapshot' WHERE row_source = 'snapshot_20260523';
    UPDATE performances SET row_source = 'incremental' WHERE row_source = 'incremental_api';
  `);

  return db;
}

export function seedSnapshotRows(db: Database, rows: SnapshotRow[]): number {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO performances (
      mt20Id, url, title, genre_hint, genre_norm, is_musical,
      "공연기간", "공연장소", "공연시간", "관람연령", "티켓가격",
      "출연진", "창작자", "제작진", "주최·주관", "기획·제작", "최종수정",
      title_normalized, Criteria, row_source, ocr_status
    ) VALUES (
      $mt20Id, $url, $title, $genre_hint, $genre_norm, $is_musical,
      $period, $venue, $runtime, $age, $price,
      $cast, $creator, $crew, $host, $planner, $modified,
      $title_normalized, $Criteria, 'snapshot', $ocr_status
    )
  `);

  let inserted = 0;
  const tx = db.transaction((batch: SnapshotRow[]) => {
    for (const r of batch) {
      const res = insert.run({
        $mt20Id: r.mt20Id,
        $url: r.url,
        $title: r.title,
        $genre_hint: r.genre_hint,
        $genre_norm: r.genre_norm,
        $is_musical: r.is_musical,
        $period: r.공연기간,
        $venue: r.공연장소,
        $runtime: r.공연시간,
        $age: r.관람연령,
        $price: r.티켓가격,
        $cast: r.출연진,
        $creator: r.창작자,
        $crew: r.제작진,
        $host: r["주최·주관"],
        $planner: r["기획·제작"],
        $modified: r.최종수정,
        $title_normalized: r.title_normalized,
        $Criteria: r.Criteria,
        $ocr_status: "pending",
      });
      if (res.changes > 0) inserted += 1;
    }
  });
  tx(rows);
  return inserted;
}
