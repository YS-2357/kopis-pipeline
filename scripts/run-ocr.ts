import { mkdirSync, unlinkSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";
import { AppleVisionOcr } from "../src/ocr/apple-vision";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    limit: { type: "string" },
    concurrency: { type: "string", default: "4" },
    "max-seconds": { type: "string" },
    db: { type: "string", default: DEFAULT_DB_PATH },
  },
});

function parseOptionalNonNegInt(raw: string | undefined, name: string): number | null {
  if (raw == null) return null;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`Invalid --${name} value "${raw}": expected non-negative integer`);
  }
  return Number(raw);
}

function parsePositiveInt(raw: string | undefined, name: string): number {
  const n = parseOptionalNonNegInt(raw, name);
  if (n == null || n < 1) {
    throw new Error(`Invalid --${name} value "${raw ?? ""}": expected positive integer >= 1`);
  }
  return n;
}

const LIMIT = parseOptionalNonNegInt(values.limit, "limit");
const CONCURRENCY = parsePositiveInt(values.concurrency, "concurrency");
const MAX_SECONDS = parseOptionalNonNegInt(values["max-seconds"], "max-seconds");
const DEADLINE = MAX_SECONDS != null ? Date.now() + MAX_SECONDS * 1000 : null;
const DOWNLOAD_TIMEOUT_MS = Number(process.env.OCR_DOWNLOAD_TIMEOUT_MS ?? 15000);
const TMP_DIR = resolve(import.meta.dir, "../data/work/tmp-ocr");
const OCR_ENGINE_TAG = "apple-vision-tiled-v1";

interface PendingRow {
  mt20Id: string;
  poster_url: string;
  styurls_json: string;
  cast_col: string;
  creator_col: string;
  crew_col: string;
  host_col: string;
  planner_col: string;
}

type DownloadResult =
  | { status: "ok"; path: string; sha256: string }
  | { status: "non-image" }
  | { status: "error"; message: string };

async function downloadTemp(url: string, prefix: string): Promise<DownloadResult> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!res.ok) return { status: "error", message: `HTTP ${res.status} for ${url}` };
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (contentType && !contentType.startsWith("image/")) return { status: "non-image" };
    const buf = new Uint8Array(await res.arrayBuffer());
    const sha256 = new Bun.CryptoHasher("sha256").update(buf).digest("hex");
    const ext = extname(new URL(url).pathname) || ".jpg";
    const path = join(TMP_DIR, `${prefix}_${sha256.slice(0, 12)}${ext}`);
    await Bun.write(path, buf);
    return { status: "ok", path, sha256 };
  } catch (err) {
    return { status: "error", message: `${url}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

async function main() {
  mkdirSync(TMP_DIR, { recursive: true });
  const db = openStore(values.db);
  const ocr = new AppleVisionOcr();

  const limitSql = LIMIT != null ? `LIMIT ${LIMIT}` : "";
  const pending = db
    .query(
      `SELECT mt20Id, poster_url, styurls_json,
              "출연진" as cast_col, "창작자" as creator_col, "제작진" as crew_col,
              "주최·주관" as host_col, "기획·제작" as planner_col
       FROM performances
       WHERE api_synced_at IS NOT NULL AND ocr_status = 'pending'
       ORDER BY rowid
       ${limitSql}`,
    )
    .all() as PendingRow[];

  console.log(`Running OCR on ${pending.length} pending rows (concurrency=${CONCURRENCY})...`);

  const insertImg = db.prepare(`
    INSERT OR REPLACE INTO ocr_images (
      mt20Id, kind, url, sha256, ocr_text, avg_confidence, elapsed_ms, error, created_at
    ) VALUES (
      $mt20Id, $kind, $url, $sha256, $ocr_text, $avg_confidence, $elapsed_ms, $error, $created_at
    )
  `);

  const updatePerf = db.prepare(`
    UPDATE performances
    SET ocr_status = $status,
        ocr_confidence = $conf,
        ocr_engine = $engine
    WHERE mt20Id = $mt20Id
  `);

  let done = 0;
  let errorCount = 0;
  let totalImages = 0;

  async function processRow(row: PendingRow) {
    try {
      await processRowInner(row);
    } catch (err) {
      errorCount += 1;
      console.error(`  [ERROR] ocr ${row.mt20Id}: ${err instanceof Error ? err.message : String(err)}`);
      updatePerf.run({
        $mt20Id: row.mt20Id,
        $status: "error",
        $conf: null,
        $engine: OCR_ENGINE_TAG,
      });
    }
  }

  async function processRowInner(row: PendingRow) {
    const styurls = JSON.parse(row.styurls_json || "[]") as string[];
    const targets: { kind: "poster" | "styurl"; url: string }[] = [];
    if (row.poster_url) targets.push({ kind: "poster", url: row.poster_url });
    for (const u of styurls) {
      if (u && u !== row.poster_url) targets.push({ kind: "styurl", url: u });
    }

    if (targets.length === 0) {
      updatePerf.run({
        $mt20Id: row.mt20Id,
        $status: "done",
        $conf: null,
        $engine: OCR_ENGINE_TAG,
      });
      return;
    }

    const downloaded: { kind: "poster" | "styurl"; url: string; path: string; sha256: string }[] = [];
    const downloadErrors: string[] = [];
    for (const [idx, t] of targets.entries()) {
      const dl = await downloadTemp(t.url, `${row.mt20Id}_${t.kind}_${idx}`);
      if (dl.status === "ok") {
        downloaded.push({ ...t, path: dl.path, sha256: dl.sha256 });
      } else if (dl.status === "error") {
        downloadErrors.push(dl.message);
      }
    }

    if (downloaded.length === 0 && downloadErrors.length > 0) {
      throw new Error(`all image downloads failed (${downloadErrors.join("; ")})`);
    }

    let results: Awaited<ReturnType<AppleVisionOcr["recognizeBatch"]>> = [];
    try {
      results = await ocr.recognizeBatch(downloaded.map((d) => d.path));
    } finally {
      // Delete temp images immediately after OCR per retention policy
      for (const d of downloaded) {
        try {
          unlinkSync(d.path);
        } catch {
          // ignore already removed
        }
      }
    }

    const now = new Date().toISOString();
    const texts: string[] = [];
    const confs: number[] = [];

    for (let i = 0; i < downloaded.length; i++) {
      const d = downloaded[i]!;
      const r = results[i];
      totalImages += 1;
      insertImg.run({
        $mt20Id: row.mt20Id,
        $kind: d.kind,
        $url: d.url,
        $sha256: d.sha256,
        $ocr_text: r?.text ?? "",
        $avg_confidence: r?.avgConfidence ?? null,
        $elapsed_ms: r?.elapsedMs ?? 0,
        $error: r?.error ?? null,
        $created_at: now,
      });
      if (r?.text) texts.push(r.text);
      if (r?.avgConfidence != null) confs.push(r.avgConfidence);
    }

    const avgConf = confs.length ? Number((confs.reduce((a, b) => a + b, 0) / confs.length).toFixed(3)) : null;

    updatePerf.run({
      $mt20Id: row.mt20Id,
      $status: "done",
      $conf: avgConf,
      $engine: OCR_ENGINE_TAG,
    });

    done += 1;
    if (done % 10 === 0 || done === pending.length) {
      console.log(`  ocr done ${done}/${pending.length} (${totalImages} images processed)`);
    }
  }

  // Bounded worker pool
  let cursor = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, pending.length) }, async () => {
    while (cursor < pending.length) {
      if (DEADLINE != null && Date.now() >= DEADLINE) break;
      const idx = cursor++;
      await processRow(pending[idx]!);
    }
  });
  await Promise.all(workers);

  console.log(`OCR complete: ${done} rows, ${totalImages} images, ${errorCount} errors (temp files deleted)`);
  if (errorCount > 0) process.exitCode = 1;
  db.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
