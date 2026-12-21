import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import ExcelJS from "exceljs";
import { KopisClient } from "../src/kopis/client";
import { AppleVisionOcr } from "../src/ocr/apple-vision";
import { PaddleOcr } from "../src/ocr/paddle";
import type { OcrEngine, OcrResult } from "../src/ocr/types";

import { DEFAULT_SNAPSHOT_SHEET, DEFAULT_XLSX_PATH } from "../src/data/snapshot";

const CONFIG = {
  xlsxPath: DEFAULT_XLSX_PATH,
  targetSheetName: DEFAULT_SNAPSHOT_SHEET,
  imageDir: resolve(
    process.env.OCR_BENCH_IMAGE_DIR ?? resolve(import.meta.dir, "../tests/fixtures/bench-images"),
  ),
  jsonOut: resolve(import.meta.dir, "../data/work/ocr-benchmark.json"),
  mdOut: resolve(import.meta.dir, "../data/work/ocr-benchmark.md"),
  targetImageCount: Number(process.env.OCR_BENCH_IMAGES ?? 20),
  minIntervalMs: Number(process.env.KOPIS_MIN_INTERVAL_MS ?? 100),
};

interface BenchImage {
  mt20Id: string;
  title: string;
  year: string;
  kind: "poster" | "styurl";
  url: string;
  localPath: string;
  bytes: number;
}

function cellToString(val: unknown): string {
  if (val == null) return "";
  if (typeof val === "object" && "text" in (val as Record<string, unknown>)) {
    return String((val as { text: unknown }).text ?? "").trim();
  }
  return String(val).trim();
}

async function loadCandidateIds(): Promise<
  { mt20Id: string; title: string; year: string; criteria: string }[]
> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(CONFIG.xlsxPath, {
    entries: "emit",
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "ignore",
    worksheets: "emit",
  });

  const candidates: { mt20Id: string; title: string; year: string; criteria: string }[] = [];
  for await (const ws of reader) {
    if ((ws as unknown as { name: string }).name !== CONFIG.targetSheetName) {
      for await (const _ of ws) {
        // drain
      }
      continue;
    }
    let headers: string[] = [];
    let rowNum = 0;
    for await (const row of ws) {
      rowNum += 1;
      const values = row.values as unknown[];
      if (rowNum === 1) {
        headers = values.slice(1).map(cellToString);
        continue;
      }
      const get = (name: string) => {
        const idx = headers.indexOf(name);
        return idx >= 0 ? cellToString(values[idx + 1]) : "";
      };
      const mt20Id = get("mt20Id");
      const cast = get("출연진");
      const creator = get("창작자");
      const criteria = get("Criteria");
      const period = get("공연기간");
      const year = period.match(/(\d{4})\.\d{2}\.\d{2}/)?.[1] ?? "";
      // Prioritize rows missing cast/creator where OCR is most needed
      if (mt20Id && (creator === "" || cast === "해당정보 없음" || cast === "")) {
        candidates.push({ mt20Id, title: get("title"), year, criteria });
      }
    }
    break;
  }

  // Pick diverse years: old (2015-2018), mid (2019-2022), recent (2023-2026)
  const pickByYears = (minY: number, maxY: number, count: number) =>
    candidates
      .filter((c) => {
        const y = Number(c.year);
        return y >= minY && y <= maxY && c.criteria.startsWith("included");
      })
      .filter((_, i) => i % 7 === 0)
      .slice(0, count);

  return [
    ...pickByYears(2015, 2018, 5),
    ...pickByYears(2019, 2022, 5),
    ...pickByYears(2023, 2026, 6),
  ];
}

async function downloadBenchImages(): Promise<BenchImage[]> {
  mkdirSync(CONFIG.imageDir, { recursive: true });
  const candidates = await loadCandidateIds();
  const client = new KopisClient({ minIntervalMs: CONFIG.minIntervalMs });
  const images: BenchImage[] = [];

  for (const c of candidates) {
    if (images.length >= CONFIG.targetImageCount) break;
    const detail = await client.getDetail(c.mt20Id);
    if (!detail) continue;

    const urls: { kind: "poster" | "styurl"; url: string }[] = [];
    if (detail.poster) urls.push({ kind: "poster", url: detail.poster });
    for (const s of detail.styurls.slice(0, 2)) urls.push({ kind: "styurl", url: s });

    for (const [idx, u] of urls.entries()) {
      if (images.length >= CONFIG.targetImageCount) break;
      const ext = extname(new URL(u.url).pathname) || ".jpg";
      const fileName = `${c.mt20Id}_${u.kind}_${idx}${ext}`;
      const localPath = join(CONFIG.imageDir, fileName);

      if (!existsSync(localPath)) {
        const res = await fetch(u.url);
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        await Bun.write(localPath, buf);
      }
      const bytes = Bun.file(localPath).size;
      images.push({
        mt20Id: c.mt20Id,
        title: c.title,
        year: c.year,
        kind: u.kind,
        url: u.url,
        localPath,
        bytes,
      });
    }
  }
  return images;
}

function summarize(engineName: string, results: OcrResult[]) {
  const ok = results.filter((r) => !r.error);
  const totalMs = results.reduce((acc, r) => acc + r.elapsedMs, 0);
  const avgMs = totalMs / Math.max(1, results.length);
  const totalChars = ok.reduce((acc, r) => acc + r.text.length, 0);
  const totalLines = ok.reduce((acc, r) => acc + r.lineCount, 0);
  const confs = ok.map((r) => r.avgConfidence).filter((v): v is number => v != null);
  const avgConf = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : null;
  const projected52kHours = (avgMs * 52_000) / 1000 / 3600;

  return {
    engine: engineName,
    images: results.length,
    errors: results.length - ok.length,
    totalSec: Number((totalMs / 1000).toFixed(2)),
    avgMsPerImage: Math.round(avgMs),
    projected52kHours: Number(projected52kHours.toFixed(1)),
    avgChars: Math.round(totalChars / Math.max(1, ok.length)),
    avgLines: Number((totalLines / Math.max(1, ok.length)).toFixed(1)),
    avgConfidence: avgConf == null ? null : Number(avgConf.toFixed(3)),
  };
}

async function main() {
  console.log(`Downloading up to ${CONFIG.targetImageCount} KOPIS benchmark images...`);
  const images = await downloadBenchImages();
  if (images.length === 0) throw new Error("No benchmark images downloaded");
  console.log(`Ready: ${images.length} images in ${CONFIG.imageDir}`);

  const paths = images.map((i) => i.localPath);
  const engines: OcrEngine[] = [new AppleVisionOcr(), new PaddleOcr()];
  const allResults: Record<string, OcrResult[]> = {};
  const summaries = [];

  for (const engine of engines) {
    console.log(`Running ${engine.name} on ${paths.length} images...`);
    const t0 = performance.now();
    const results = await engine.recognizeBatch(paths);
    const wallSec = ((performance.now() - t0) / 1000).toFixed(2);
    allResults[engine.name] = results;
    const s = { ...summarize(engine.name, results), wallSec: Number(wallSec) };
    summaries.push(s);
    console.log("  summary:", s);
  }

  writeFileSync(
    CONFIG.jsonOut,
    JSON.stringify({ generatedAt: new Date().toISOString(), summaries, images, allResults }, null, 2),
    "utf8",
  );

  // Build readable side-by-side Markdown report
  const md: string[] = [
    "# OCR Benchmark Report (KOPIS Posters + Styurls)",
    "",
    "| Engine | Images | Errors | Wall (s) | Avg ms/img | Est. 52k imgs (hr) | Avg Chars | Avg Lines | Avg Conf |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const s of summaries) {
    md.push(
      `| ${s.engine} | ${s.images} | ${s.errors} | ${s.wallSec} | ${s.avgMsPerImage} | ${s.projected52kHours} | ${s.avgChars} | ${s.avgLines} | ${s.avgConfidence ?? "-"} |`,
    );
  }
  md.push("", "## Sample Side-by-Side Extracts (first 8 images)", "");

  for (const [idx, img] of images.slice(0, 8).entries()) {
    md.push(
      `### ${idx + 1}. \`${basename(img.localPath)}\` (${img.title}, ${img.year}, ${img.kind}, ${Math.round(img.bytes / 1024)}KB)`,
    );
    for (const engine of engines) {
      const r = allResults[engine.name]?.[idx];
      const preview = (r?.text ?? "").replace(/\n/g, " / ").slice(0, 400);
      md.push(
        `- **${engine.name}** (${r?.elapsedMs ?? 0}ms, ${r?.lineCount ?? 0} lines, conf=${r?.avgConfidence?.toFixed(2) ?? "-"}): ${preview || "(empty)"}`,
      );
    }
    md.push("");
  }

  writeFileSync(CONFIG.mdOut, md.join("\n"), "utf8");
  console.log(`\nSaved reports:\n  - ${CONFIG.mdOut}\n  - ${CONFIG.jsonOut}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
