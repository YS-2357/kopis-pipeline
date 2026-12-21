import { parseArgs } from "node:util";
import { KopisClient, type KopisDetail, type KopisListItem } from "../src/kopis/client";
import { DEFAULT_XLSX_PATH, isEmptyOrNone, readSnapshot, rowNeedsOcr } from "../src/data/snapshot";
import { DEFAULT_DB_PATH, openStore, seedSnapshotRows } from "../src/data/store";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    "limit-existing": { type: "string" },
    "limit-incremental": { type: "string" },
    "incremental-from": { type: "string" },
    genre: { type: "string", default: "GGGA" },
    "skip-existing": { type: "boolean", default: false },
    "skip-incremental": { type: "boolean", default: false },
    "max-seconds": { type: "string" },
    db: { type: "string", default: DEFAULT_DB_PATH },
    xlsx: { type: "string", default: DEFAULT_XLSX_PATH },
  },
});

function parseOptionalNonNegInt(raw: string | undefined, name: string): number | null {
  if (raw == null) return null;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`Invalid --${name} value "${raw}": expected non-negative integer`);
  }
  return Number(raw);
}

const LIMIT_EXISTING = parseOptionalNonNegInt(values["limit-existing"], "limit-existing");
const LIMIT_INCREMENTAL = parseOptionalNonNegInt(values["limit-incremental"], "limit-incremental");
const MAX_SECONDS = parseOptionalNonNegInt(values["max-seconds"], "max-seconds");
const DEADLINE = MAX_SECONDS != null ? Date.now() + MAX_SECONDS * 1000 : null;
const INCREMENTAL_FROM_ARG = values["incremental-from"] ?? process.env.KOPIS_INCREMENTAL_FROM ?? "";
const MIN_INTERVAL_MS = Number(process.env.KOPIS_MIN_INTERVAL_MS ?? 100);

function formatYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

function addDays(ymd: string, days: number): string {
  const d = new Date(
    Number(ymd.slice(0, 4)),
    Number(ymd.slice(4, 6)) - 1,
    Number(ymd.slice(6, 8)),
  );
  d.setDate(d.getDate() + days);
  return formatYmd(d);
}

function build31DayWindows(startYmd: string, endYmd: string): { stdate: string; eddate: string }[] {
  const windows: { stdate: string; eddate: string }[] = [];
  let cur = startYmd;
  while (cur <= endYmd) {
    const next = addDays(cur, 30);
    const ed = next < endYmd ? next : endYmd;
    windows.push({ stdate: cur, eddate: ed });
    cur = addDays(ed, 1);
  }
  return windows;
}

function normText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function extractPeriodDates(period: string): { from: string; to: string } {
  const m = period.match(/\d{4}\.\d{2}\.\d{2}/g) ?? [];
  return { from: m[0] ?? "", to: m[1] ?? m[0] ?? "" };
}

function formatHost(d: KopisDetail): string {
  return [d.entrpsnmH && `${d.entrpsnmH}(주최)`, d.entrpsnmS && `${d.entrpsnmS}(주관)`]
    .filter(Boolean)
    .join(" / ");
}

function formatPlanner(d: KopisDetail): string {
  return [d.entrpsnmA && `${d.entrpsnmA}(기획)`, d.entrpsnmP && `${d.entrpsnmP}(제작)`]
    .filter(Boolean)
    .join(" / ") || d.entrpsnm;
}

async function main() {
  const db = openStore(values.db);
  const existingCount = (db.query("SELECT COUNT(*) as c FROM performances").get() as { c: number }).c;

  if (existingCount === 0) {
    console.log(`Seeding snapshot from ${values.xlsx}...`);
    const rows = await readSnapshot(values.xlsx);
    const inserted = seedSnapshotRows(db, rows);
    console.log(`Seeded ${inserted} snapshot rows into ${values.db}`);
  } else {
    console.log(`SQLite store ready (${existingCount} rows)`);
  }

  const client = new KopisClient({ minIntervalMs: MIN_INTERVAL_MS });

  // 1. Existing snapshot rows: check KOPIS API updates & capture poster/styurls
  if (!values["skip-existing"]) {
    const limitSql = LIMIT_EXISTING != null ? `LIMIT ${LIMIT_EXISTING}` : "";
    const pendingExisting = db
      .query(
        `SELECT mt20Id, title, "공연기간" as period, "관람연령" as age, "티켓가격" as price,
                "출연진" as cast_col, "제작진" as crew_col, "최종수정" as modified
         FROM performances
         WHERE row_source = 'snapshot' AND api_synced_at IS NULL
         ORDER BY rowid
         ${limitSql}`,
      )
      .all() as {
      mt20Id: string;
      title: string;
      period: string;
      age: string;
      price: string;
      cast_col: string;
      crew_col: string;
      modified: string;
    }[];

    console.log(`Syncing ${pendingExisting.length} existing snapshot rows...`);
    const updateStmt = db.prepare(`
      UPDATE performances
      SET title = $title,
          "공연기간" = $period,
          "관람연령" = $age,
          "티켓가격" = $price,
          api_updated_at = $api_updated_at,
          api_diff_fields = $api_diff_fields,
          poster_url = $poster_url,
          styurls_json = $styurls_json,
          api_synced_at = $synced_at
      WHERE mt20Id = $mt20Id
    `);

    let updatedCount = 0;
    let notFoundCount = 0;
    let errorCount = 0;
    let checkedCount = 0;

    for (const [i, row] of pendingExisting.entries()) {
      if (DEADLINE != null && Date.now() >= DEADLINE) {
        console.log(`  existing sync stopped at time budget (${MAX_SECONDS}s)`);
        break;
      }
      let detail: KopisDetail | null;
      try {
        detail = await client.getDetail(row.mt20Id);
      } catch (err) {
        errorCount += 1;
        console.error(`  [ERROR] existing ${row.mt20Id}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      checkedCount += 1;
      const now = new Date().toISOString();
      if (!detail) {
        notFoundCount += 1;
        updateStmt.run({
          $mt20Id: row.mt20Id,
          $title: row.title,
          $period: row.period,
          $age: row.age,
          $price: row.price,
          $api_updated_at: "NOT_FOUND",
          $api_diff_fields: "",
          $poster_url: "",
          $styurls_json: "[]",
          $synced_at: now,
        });
        continue;
      }

      const diffs: string[] = [];
      const p = extractPeriodDates(row.period);
      if (normText(row.title) !== normText(detail.prfnm)) diffs.push("title");
      if (p.from !== normText(detail.prfpdfrom) || p.to !== normText(detail.prfpdto)) {
        diffs.push("공연기간");
      }
      if (!isEmptyOrNone(detail.prfage) && normText(row.age) !== normText(detail.prfage)) {
        diffs.push("관람연령");
      }
      if (!isEmptyOrNone(detail.pcseguidance) && normText(row.price) !== normText(detail.pcseguidance)) {
        diffs.push("티켓가격");
      }
      const rowModifiedIso = row.modified ? row.modified.slice(0, 10).replace(/\./g, "-") : "";
      const apiModifiedIso = detail.updatedate.slice(0, 10);
      const applyUpdates = !rowModifiedIso || apiModifiedIso > rowModifiedIso;
      if (diffs.length > 0 && applyUpdates) updatedCount += 1;

      updateStmt.run({
        $mt20Id: row.mt20Id,
        $title: applyUpdates && detail.prfnm ? detail.prfnm : row.title,
        $period:
          applyUpdates && detail.prfpdfrom
            ? `${detail.prfpdfrom} ~ ${detail.prfpdto}`
            : row.period,
        $age: applyUpdates && !isEmptyOrNone(detail.prfage) ? detail.prfage : row.age,
        $price: applyUpdates && !isEmptyOrNone(detail.pcseguidance) ? detail.pcseguidance : row.price,
        $api_updated_at: detail.updatedate,
        $api_diff_fields: diffs.join(","),
        $poster_url: detail.poster,
        $styurls_json: JSON.stringify(detail.styurls),
        $synced_at: now,
      });

      if ((i + 1) % 25 === 0) console.log(`  existing synced ${i + 1}/${pendingExisting.length}`);
    }
    console.log(
      `Existing sync done: ${checkedCount} checked, ${updatedCount} updated since snapshot, ${notFoundCount} not found, ${errorCount} errors`,
    );
    if (errorCount > 0) process.exitCode = 1;
  }

  // 2. Incremental all-genre collection (union of afterdate=from and stdate=from+1..today)
  if (!values["skip-incremental"] && (DEADLINE == null || Date.now() < DEADLINE)) {
    const derivedFrom = (
      db
        .query(
          `SELECT MAX(REPLACE(SUBSTR("최종수정", 1, 10), '.', '')) as max_ymd
           FROM performances
           WHERE row_source = 'snapshot' AND LENGTH("최종수정") >= 10`,
        )
        .get() as { max_ymd: string | null }
    )?.max_ymd;
    const incrementalFrom = INCREMENTAL_FROM_ARG || derivedFrom || "";
    if (!/^\d{8}$/.test(incrementalFrom)) {
      throw new Error(
        `Cannot determine incremental start date (got "${incrementalFrom}"). Pass --incremental-from YYYYMMDD or set KOPIS_INCREMENTAL_FROM.`,
      );
    }
    const today = formatYmd(new Date());
    const startStdate = addDays(incrementalFrom, 1);
    const windows = build31DayWindows(startStdate, today);
    const knownIds = new Set(
      (db.query("SELECT mt20Id FROM performances").all() as { mt20Id: string }[]).map((r) => r.mt20Id),
    );

    const newCandidates = new Map<string, KopisListItem>();
    // For small E2E limits, scan most recent windows first to avoid unnecessary full-history list calls
    const orderedWindows = LIMIT_INCREMENTAL != null ? [...windows].reverse() : windows;

    const shcate = values.genre && values.genre.toLowerCase() !== "all" ? values.genre : undefined;
    console.log(
      `Scanning ${orderedWindows.length} windows (${startStdate}..${today}, afterdate=${incrementalFrom}, genre=${shcate ?? "all"})...`,
    );

    for (const w of orderedWindows) {
      if (DEADLINE != null && Date.now() >= DEADLINE) {
        console.log(`  incremental window scan stopped at time budget (${MAX_SECONDS}s)`);
        break;
      }
      const [byPeriod, byAfter] = await Promise.all([
        client.listPerformances({ stdate: w.stdate, eddate: w.eddate, shcate }),
        client.listPerformances({
          stdate: w.stdate,
          eddate: w.eddate,
          afterdate: incrementalFrom,
          shcate,
        }),
      ]);
      for (const item of [...byPeriod, ...byAfter]) {
        if (!item.mt20id || knownIds.has(item.mt20id)) continue;
        newCandidates.set(item.mt20id, item);
      }
      if (LIMIT_INCREMENTAL != null && newCandidates.size >= LIMIT_INCREMENTAL * 3) break;
    }

    // Prioritize musicals (뮤지컬) first, plus non-musical candidates with musical keyword or sample
    const allNew = [...newCandidates.values()];
    const musicals = allNew.filter((x) => x.genrenm === "뮤지컬");
    const nonMusicals = allNew.filter((x) => x.genrenm !== "뮤지컬");

    let selected: KopisListItem[];
    if (LIMIT_INCREMENTAL != null) {
      const mCount = Math.min(musicals.length, Math.max(1, Math.floor(LIMIT_INCREMENTAL * 0.7)));
      selected = [...musicals.slice(0, mCount), ...nonMusicals.slice(0, LIMIT_INCREMENTAL - mCount)];
    } else {
      selected = allNew;
    }

    console.log(
      `Fetching detail for ${selected.length} incremental rows (musicals=${selected.filter((x) => x.genrenm === "뮤지컬").length}, other=${selected.filter((x) => x.genrenm !== "뮤지컬").length})...`,
    );

    const insertInc = db.prepare(`
      INSERT OR IGNORE INTO performances (
        mt20Id, url, title, genre_hint, genre_norm, is_musical,
        "공연기간", "공연장소", "공연시간", "관람연령", "티켓가격",
        "출연진", "창작자", "제작진", "주최·주관", "기획·제작", "최종수정",
        title_normalized, Criteria,
        row_source, api_updated_at, api_diff_fields, needs_review,
        api_synced_at, poster_url, styurls_json, ocr_status
      ) VALUES (
        $mt20Id, $url, $title, $genre_hint, $genre_norm, $is_musical,
        $period, $venue, $runtime, $age, $price,
        $cast, '', $crew, $host, $planner, $modified,
        '', '',
        'incremental', $api_updated_at, '', $needs_review,
        $synced_at, $poster_url, $styurls_json, $ocr_status
      )
    `);

    let insertedInc = 0;
    let incErrors = 0;
    for (const item of selected) {
      if (DEADLINE != null && Date.now() >= DEADLINE) {
        console.log(`  incremental sync stopped at time budget (${MAX_SECONDS}s)`);
        break;
      }
      let detail: KopisDetail | null;
      try {
        detail = await client.getDetail(item.mt20id);
      } catch (err) {
        incErrors += 1;
        console.error(`  [ERROR] incremental ${item.mt20id}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (!detail) continue;

      const isMusical = detail.genrenm === "뮤지컬";
      const host = formatHost(detail);
      const planner = formatPlanner(detail);
      const needsOcr = rowNeedsOcr({
        창작자: "",
        출연진: detail.prfcast,
        제작진: detail.prfcrew,
        "주최·주관": host,
        "기획·제작": planner,
      });

      const res = insertInc.run({
        $mt20Id: detail.mt20id,
        $url: `https://kopis.or.kr/por/db/pblprfr/pblprfrView.do?menuId=MNU_00020&mt20Id=${detail.mt20id}`,
        $title: detail.prfnm,
        $genre_hint: detail.genrenm,
        $genre_norm: detail.genrenm,
        $is_musical: isMusical ? "TRUE" : "FALSE",
        $period: `${detail.prfpdfrom} ~ ${detail.prfpdto}`,
        $venue: detail.fcltynm,
        $runtime: detail.prfruntime,
        $age: detail.prfage,
        $price: detail.pcseguidance,
        $cast: detail.prfcast || "해당정보 없음",
        $crew: detail.prfcrew || "해당정보 없음",
        $host: host || "해당정보 없음",
        $planner: planner || "해당정보 없음",
        $modified: detail.updatedate.slice(0, 10).replace(/-/g, "."),
        $api_updated_at: detail.updatedate,
        $needs_review: isMusical ? 0 : 1,
        $synced_at: new Date().toISOString(),
        $poster_url: detail.poster,
        $styurls_json: JSON.stringify(detail.styurls),
        $ocr_status: needsOcr ? "pending" : "skipped",
      });
      if (res.changes > 0) insertedInc += 1;
    }
    console.log(`Incremental sync done: ${insertedInc} new rows inserted, ${incErrors} errors`);
    if (incErrors > 0) process.exitCode = 1;
  }

  console.log(`Total KOPIS API calls: ${client.callCount}`);
  db.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
