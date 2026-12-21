import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import ExcelJS from "exceljs";
import { KopisClient, type KopisDetail } from "../src/kopis/client";

import { DEFAULT_SNAPSHOT_SHEET, DEFAULT_XLSX_PATH } from "../src/data/snapshot";

const CONFIG = {
  xlsxPath: DEFAULT_XLSX_PATH,
  targetSheetName: DEFAULT_SNAPSHOT_SHEET,
  reportPath: resolve(import.meta.dir, "../data/work/cross-validation-report.json"),
  sampleSize: Number(process.env.CV_SAMPLES ?? 200),
  minIntervalMs: Number(process.env.KOPIS_MIN_INTERVAL_MS ?? 100),
  gggaRecallWindows: [
    { label: "2018-05", stdate: "20180501", eddate: "20180531" },
    { label: "2021-10", stdate: "20211001", eddate: "20211031" },
    { label: "2024-11", stdate: "20241101", eddate: "20241130" },
    { label: "2026-04", stdate: "20260401", eddate: "20260430" },
  ],
  allGenreWindow: { label: "2026-04-15..28", stdate: "20260415", eddate: "20260428" },
  seed: Number(process.env.CV_SEED ?? 42),
};

interface Sheet7Row {
  rowNum: number;
  mt20Id: string;
  url: string;
  title: string;
  genre_hint: string;
  genre_norm: string;
  is_musical: string;
  공연기간: string;
  공연장소: string;
  공연시간: string;
  관람연령: string;
  티켓가격: string;
  출연진: string;
  창작자: string;
  제작진: string;
  "주최·주관": string;
  "기획·제작": string;
  최종수정: string;
  title_normalized: string;
  Criteria: string;
}

function cellToString(val: unknown): string {
  if (val == null) return "";
  if (typeof val === "object" && "text" in (val as Record<string, unknown>)) {
    return String((val as { text: unknown }).text ?? "").trim();
  }
  if (typeof val === "object" && "result" in (val as Record<string, unknown>)) {
    return String((val as { result: unknown }).result ?? "").trim();
  }
  return String(val).trim();
}

function normText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function isEmptyOrNone(s: string): boolean {
  const t = normText(s);
  return t === "" || t === "해당정보 없음" || t === "없음";
}

function extractPeriodDates(period: string): { from: string; to: string } {
  const matches = period.match(/\d{4}\.\d{2}\.\d{2}/g) ?? [];
  return { from: matches[0] ?? "", to: matches[1] ?? matches[0] ?? "" };
}

function extractStartYear(period: string): string {
  return period.match(/(\d{4})\.\d{2}\.\d{2}/)?.[1] ?? "unknown";
}

function seededShuffle<T>(arr: T[], seed: number): T[] {
  const out = [...arr];
  let s = seed >>> 0;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

function runSelfChecks(): void {
  const d = extractPeriodDates("2018.10.05(금) ~ 2018.12.02(일)");
  if (d.from !== "2018.10.05" || d.to !== "2018.12.02") {
    throw new Error(`extractPeriodDates self-check failed: ${JSON.stringify(d)}`);
  }
  if (!isEmptyOrNone("해당정보 없음") || !isEmptyOrNone("  ") || isEmptyOrNone("홍길동")) {
    throw new Error("isEmptyOrNone self-check failed");
  }
}

async function readSheet7(xlsxPath: string, sheetName: string): Promise<Sheet7Row[]> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(xlsxPath, {
    entries: "emit",
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "ignore",
    worksheets: "emit",
  });

  const rows: Sheet7Row[] = [];
  let found = false;

  for await (const ws of reader) {
    if ((ws as unknown as { name: string }).name !== sheetName) {
      for await (const _ of ws) {
        // drain non-target sheet
      }
      continue;
    }
    found = true;
    let headers: string[] = [];
    let rowNum = 0;

    for await (const row of ws) {
      rowNum += 1;
      const values = row.values as unknown[];
      if (rowNum === 1) {
        headers = values.slice(1).map(cellToString);
        continue;
      }
      const rec: Record<string, string> = {};
      for (let i = 0; i < headers.length; i++) {
        const key = headers[i];
        if (key) rec[key] = cellToString(values[i + 1]);
      }
      if (!rec.mt20Id) continue;
      rows.push({
        rowNum,
        mt20Id: rec.mt20Id,
        url: rec.url ?? "",
        title: rec.title ?? "",
        genre_hint: rec.genre_hint ?? "",
        genre_norm: rec.genre_norm ?? "",
        is_musical: rec.is_musical ?? "",
        공연기간: rec["공연기간"] ?? "",
        공연장소: rec["공연장소"] ?? "",
        공연시간: rec["공연시간"] ?? "",
        관람연령: rec["관람연령"] ?? "",
        티켓가격: rec["티켓가격"] ?? "",
        출연진: rec["출연진"] ?? "",
        창작자: rec["창작자"] ?? "",
        제작진: rec["제작진"] ?? "",
        "주최·주관": rec["주최·주관"] ?? "",
        "기획·제작": rec["기획·제작"] ?? "",
        최종수정: rec["최종수정"] ?? "",
        title_normalized: rec.title_normalized ?? "",
        Criteria: rec.Criteria ?? "",
      });
    }
    break;
  }

  if (!found) throw new Error(`Sheet "${sheetName}" not found in ${xlsxPath}`);
  return rows;
}

function countBy<T>(items: T[], keyFn: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const k = keyFn(item) || "(empty)";
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]));
}

function pickStratifiedSample(rows: Sheet7Row[], targetSize: number, seed: number): Sheet7Row[] {
  const picked = new Map<string, Sheet7Row>();

  // 1. Prioritize rows where genre_hint != 뮤지컬 or is_musical != TRUE (up to 40)
  const nonMusicalHint = seededShuffle(
    rows.filter((r) => r.genre_hint !== "뮤지컬" || r.is_musical.toUpperCase() !== "TRUE"),
    seed + 1,
  );
  for (const r of nonMusicalHint.slice(0, 40)) picked.set(r.mt20Id, r);

  // 2. Stratify remaining across year buckets x included/excluded
  const buckets = new Map<string, Sheet7Row[]>();
  for (const r of rows) {
    if (picked.has(r.mt20Id)) continue;
    const y = Number(extractStartYear(r.공연기간));
    const era =
      !y ? "unknown" : y <= 2017 ? "<=2017" : y <= 2020 ? "2018-2020" : y <= 2023 ? "2021-2023" : y <= 2025 ? "2024-2025" : "2026+";
    const inc = r.Criteria.startsWith("included") ? "included" : "other";
    const key = `${era}:${inc}`;
    const list = buckets.get(key) ?? [];
    list.push(r);
    buckets.set(key, list);
  }

  const remaining = targetSize - picked.size;
  const bucketKeys = [...buckets.keys()].sort();
  const perBucket = Math.max(1, Math.ceil(remaining / bucketKeys.length));

  for (const [idx, key] of bucketKeys.entries()) {
    const shuffled = seededShuffle(buckets.get(key)!, seed + 10 + idx);
    for (const r of shuffled.slice(0, perBucket)) {
      if (picked.size >= targetSize) break;
      picked.set(r.mt20Id, r);
    }
  }

  return [...picked.values()].slice(0, targetSize);
}

function compareRow(row: Sheet7Row, api: KopisDetail) {
  const period = extractPeriodDates(row.공연기간);
  const titleMatch = normText(row.title) === normText(api.prfnm);
  const genreMatch = normText(row.genre_hint) === normText(api.genrenm);
  const dateFromMatch = period.from === normText(api.prfpdfrom);
  const dateToMatch = period.to === normText(api.prfpdto);
  const venueExact = normText(row.공연장소) === normText(api.fcltynm);
  const venueContains =
    !isEmptyOrNone(row.공연장소) &&
    !isEmptyOrNone(api.fcltynm) &&
    (normText(api.fcltynm).includes(normText(row.공연장소)) ||
      normText(row.공연장소).includes(normText(api.fcltynm)));

  const sheetCastEmpty = isEmptyOrNone(row.출연진);
  const apiCastPresent = !isEmptyOrNone(api.prfcast);
  const sheetCrewEmpty = isEmptyOrNone(row.제작진);
  const apiCrewPresent = !isEmptyOrNone(api.prfcrew);

  return {
    mt20Id: row.mt20Id,
    Criteria: row.Criteria,
    titleMatch,
    genreMatch,
    dateMatch: dateFromMatch && dateToMatch,
    venueExact,
    venueContains,
    apiUpdatedAfterSnapshot: api.updatedate > "2026-05-23",
    sheetCastEmpty,
    apiCastPresent,
    sheetCrewEmpty,
    apiCrewPresent,
    hasPoster: api.poster.length > 0,
    styurlCount: api.styurls.length,
    hasSty: api.sty.length > 0,
    musicallicense: api.musicallicense,
    musicalcreate: api.musicalcreate,
    diff: {
      title: titleMatch ? undefined : { sheet: row.title, api: api.prfnm },
      genre: genreMatch ? undefined : { sheet: row.genre_hint, api: api.genrenm },
      period:
        dateFromMatch && dateToMatch
          ? undefined
          : { sheet: `${period.from}~${period.to}`, api: `${api.prfpdfrom}~${api.prfpdto}` },
      venue: venueContains ? undefined : { sheet: row.공연장소, api: api.fcltynm },
      updatedate: api.updatedate,
    },
  };
}

async function main() {
  runSelfChecks();

  console.log(`Reading ${CONFIG.targetSheetName}...`);
  const t0 = performance.now();
  const rows = await readSheet7(CONFIG.xlsxPath, CONFIG.targetSheetName);
  const idSet = new Set(rows.map((r) => r.mt20Id));
  console.log(
    `Loaded ${rows.length} rows (${idSet.size} unique mt20Id) in ${((performance.now() - t0) / 1000).toFixed(1)}s`,
  );

  // Full sheet 7 stats
  const missingCols = [
    "출연진",
    "창작자",
    "제작진",
    "주최·주관",
    "기획·제작",
    "관람연령",
    "티켓가격",
    "공연시간",
  ] as const;
  const missingRates: Record<string, { emptyOrNone: number; pct: string }> = {};
  for (const col of missingCols) {
    const n = rows.filter((r) => isEmptyOrNone(r[col])).length;
    missingRates[col] = { emptyOrNone: n, pct: `${((n / rows.length) * 100).toFixed(1)}%` };
  }

  const sheetStats = {
    totalRows: rows.length,
    uniqueMt20Ids: idSet.size,
    duplicateMt20Ids: rows.length - idSet.size,
    genreHintCounts: countBy(rows, (r) => r.genre_hint),
    genreNormCounts: countBy(rows, (r) => r.genre_norm),
    isMusicalCounts: countBy(rows, (r) => r.is_musical),
    criteriaCounts: countBy(rows, (r) => r.Criteria),
    startYearCounts: countBy(rows, (r) => extractStartYear(r.공연기간)),
    missingRates,
  };

  // Test A: Stratified detail cross-validation
  const client = new KopisClient({ minIntervalMs: CONFIG.minIntervalMs });
  const sample = pickStratifiedSample(rows, CONFIG.sampleSize, CONFIG.seed);
  console.log(`Running Test A: ${sample.length} stratified detail calls...`);

  const notFound: { mt20Id: string; title: string; Criteria: string; 공연기간: string }[] = [];
  const comparisons: ReturnType<typeof compareRow>[] = [];

  for (const [i, row] of sample.entries()) {
    const detail = await client.getDetail(row.mt20Id);
    if (!detail) {
      notFound.push({
        mt20Id: row.mt20Id,
        title: row.title,
        Criteria: row.Criteria,
        공연기간: row.공연기간,
      });
    } else {
      comparisons.push(compareRow(row, detail));
    }
    if ((i + 1) % 50 === 0) console.log(`  detail ${i + 1}/${sample.length}`);
  }

  const foundCount = comparisons.length;
  const pct = (n: number, denom: number) =>
    denom === 0 ? "0.0%" : `${((n / denom) * 100).toFixed(1)}%`;

  const detailSummary = {
    sampled: sample.length,
    found: foundCount,
    notFound: notFound.length,
    foundPct: pct(foundCount, sample.length),
    titleMatch: `${comparisons.filter((c) => c.titleMatch).length}/${foundCount} (${pct(comparisons.filter((c) => c.titleMatch).length, foundCount)})`,
    genreMatch: `${comparisons.filter((c) => c.genreMatch).length}/${foundCount} (${pct(comparisons.filter((c) => c.genreMatch).length, foundCount)})`,
    dateMatch: `${comparisons.filter((c) => c.dateMatch).length}/${foundCount} (${pct(comparisons.filter((c) => c.dateMatch).length, foundCount)})`,
    venueExact: `${comparisons.filter((c) => c.venueExact).length}/${foundCount} (${pct(comparisons.filter((c) => c.venueExact).length, foundCount)})`,
    venueContains: `${comparisons.filter((c) => c.venueContains).length}/${foundCount} (${pct(comparisons.filter((c) => c.venueContains).length, foundCount)})`,
    updatedAfter20260523: comparisons.filter((c) => c.apiUpdatedAfterSnapshot).length,
    hasPoster: `${comparisons.filter((c) => c.hasPoster).length}/${foundCount} (${pct(comparisons.filter((c) => c.hasPoster).length, foundCount)})`,
    hasStyurls: `${comparisons.filter((c) => c.styurlCount > 0).length}/${foundCount} (${pct(comparisons.filter((c) => c.styurlCount > 0).length, foundCount)})`,
    avgStyurls: Number(
      (comparisons.reduce((acc, c) => acc + c.styurlCount, 0) / Math.max(1, foundCount)).toFixed(2),
    ),
    apiFillsEmptyCast: comparisons.filter((c) => c.sheetCastEmpty && c.apiCastPresent).length,
    apiFillsEmptyCrew: comparisons.filter((c) => c.sheetCrewEmpty && c.apiCrewPresent).length,
    notFoundSamples: notFound.slice(0, 15),
    titleMismatchSamples: comparisons
      .filter((c) => !c.titleMatch)
      .slice(0, 15)
      .map((c) => ({ mt20Id: c.mt20Id, ...c.diff.title, updatedate: c.diff.updatedate })),
    genreMismatchSamples: comparisons
      .filter((c) => !c.genreMatch)
      .slice(0, 15)
      .map((c) => ({ mt20Id: c.mt20Id, ...c.diff.genre })),
    dateMismatchSamples: comparisons
      .filter((c) => !c.dateMatch)
      .slice(0, 15)
      .map((c) => ({ mt20Id: c.mt20Id, ...c.diff.period, updatedate: c.diff.updatedate })),
  };

  // Test B1: GGGA recall across 4 historical 31-day windows
  console.log("Running Test B1: GGGA recall across 4 windows...");
  const gggaRecall = [];
  for (const w of CONFIG.gggaRecallWindows) {
    const items = await client.listPerformances({
      stdate: w.stdate,
      eddate: w.eddate,
      shcate: "GGGA",
    });
    const uniqueApi = new Map(items.map((x) => [x.mt20id, x]));
    const missing = [...uniqueApi.values()].filter((x) => !idSet.has(x.mt20id));
    gggaRecall.push({
      window: w.label,
      apiGggaCount: uniqueApi.size,
      inSheet7: uniqueApi.size - missing.length,
      missingFromSheet7: missing.length,
      recallPct: pct(uniqueApi.size - missing.length, uniqueApi.size),
      missingSamples: missing.slice(0, 10).map((x) => ({
        mt20id: x.mt20id,
        prfnm: x.prfnm,
        prfpdfrom: x.prfpdfrom,
        prfpdto: x.prfpdto,
      })),
    });
  }

  // Test B2: All-genre window (14 days before snapshot) to check non-GGGA classification
  console.log(`Running Test B2: All-genre window (${CONFIG.allGenreWindow.label})...`);
  const allGenreItems = await client.listPerformances({
    stdate: CONFIG.allGenreWindow.stdate,
    eddate: CONFIG.allGenreWindow.eddate,
  });
  const uniqueAll = new Map(allGenreItems.map((x) => [x.mt20id, x]));
  const byGenre: Record<
    string,
    { total: number; inSheet7: number; musicalKeywordNotInSheet7: { mt20id: string; prfnm: string }[] }
  > = {};
  for (const item of uniqueAll.values()) {
    const g = item.genrenm || "(empty)";
    if (!byGenre[g]) byGenre[g] = { total: 0, inSheet7: 0, musicalKeywordNotInSheet7: [] };
    byGenre[g].total += 1;
    if (idSet.has(item.mt20id)) {
      byGenre[g].inSheet7 += 1;
    } else if (/뮤지컬|musical/i.test(item.prfnm)) {
      byGenre[g].musicalKeywordNotInSheet7.push({ mt20id: item.mt20id, prfnm: item.prfnm });
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    totalApiCalls: client.callCount,
    sheetStats,
    detailCrossValidation: detailSummary,
    gggaRecall,
    allGenreWindowCheck: {
      window: CONFIG.allGenreWindow.label,
      totalUniquePerformances: uniqueAll.size,
      byGenre,
    },
  };

  mkdirSync(dirname(CONFIG.reportPath), { recursive: true });
  writeFileSync(CONFIG.reportPath, JSON.stringify(report, null, 2), "utf8");

  console.log("\n=== CROSS-VALIDATION SUMMARY ===");
  console.log(`Total API calls: ${client.callCount}`);
  console.log(`Sheet 7: ${sheetStats.totalRows} rows (${sheetStats.uniqueMt20Ids} unique mt20Id, ${sheetStats.duplicateMt20Ids} dupes)`);
  console.log("Genre hint:", sheetStats.genreHintCounts);
  console.log("Missing rates:", Object.fromEntries(Object.entries(missingRates).map(([k, v]) => [k, v.pct])));
  console.log("\nTest A (Detail sample):");
  console.log({
    sampled: detailSummary.sampled,
    found: `${detailSummary.found} (${detailSummary.foundPct})`,
    notFound: detailSummary.notFound,
    titleMatch: detailSummary.titleMatch,
    genreMatch: detailSummary.genreMatch,
    dateMatch: detailSummary.dateMatch,
    venueExact: detailSummary.venueExact,
    venueContains: detailSummary.venueContains,
    updatedAfter20260523: detailSummary.updatedAfter20260523,
    hasPoster: detailSummary.hasPoster,
    hasStyurls: detailSummary.hasStyurls,
    avgStyurls: detailSummary.avgStyurls,
    apiFillsEmptyCast: detailSummary.apiFillsEmptyCast,
    apiFillsEmptyCrew: detailSummary.apiFillsEmptyCrew,
  });
  console.log("\nTest B1 (GGGA Recall):");
  for (const r of gggaRecall) {
    console.log(`  ${r.window}: ${r.inSheet7}/${r.apiGggaCount} (${r.recallPct}), missing=${r.missingFromSheet7}`);
  }
  console.log(`\nTest B2 (All-genre ${CONFIG.allGenreWindow.label}, total=${uniqueAll.size}):`);
  for (const [g, info] of Object.entries(byGenre)) {
    console.log(
      `  ${g}: inSheet7=${info.inSheet7}/${info.total}, musicalKeywordNotInSheet7=${info.musicalKeywordNotInSheet7.length}`,
    );
  }
  console.log(`\nFull report saved to: ${CONFIG.reportPath}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
