import { Database } from "bun:sqlite";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeLlmCredits } from "../src/ocr/normalize-credits";
import {
  callVlmProvider,
  cleanupFiles,
  downloadVlmImages,
  parseVlmProviders,
  runVlmWorkStealingQueue,
  VLM_PROVIDER_SPECS,
  type VlmProvider,
} from "../src/ocr/vlm-providers";

interface TargetRow {
  mt20Id: string;
  title: string;
  ocr_confidence: number | null;
  images: { url: string; kind: string }[];
}

interface VlmResultRecord {
  mt20Id: string;
  provider: VlmProvider;
  model: string;
  ocr_creator: string;
  ocr_crew: string;
  ocr_cast: string;
  ocr_organizer: string;
  elapsedMs: number;
  imageCount: number;
  at: string;
}

const DB_PATH = resolve("data/work/kopis.sqlite");
const DEFAULT_OUT = resolve("data/work/vlm-fallback-results.jsonl");
const TMP_DIR = resolve("data/work/tmp-vlm");
const SCHEMA_PATH = resolve(TMP_DIR, "schema.json");
const MAX_IMAGES_PER_ROW = 8;
const CALL_TIMEOUT_MS = 90_000;

const SCHEMA = {
  type: "object",
  properties: {
    creator: { type: "string" },
    crew: { type: "string" },
    cast: { type: "string" },
    organizer: { type: "string" },
  },
  required: ["creator", "crew", "cast", "organizer"],
  additionalProperties: false,
};
const SCHEMA_STR = JSON.stringify(SCHEMA);

const CORE_RULES = [
  "Extract Korean musical credits strictly from the image(s). Do NOT guess or use outside knowledge.",
  'Format each item as "역할:이름" comma-separated on one line.',
  "- creator: 원작, 극본, 극작, 작가, 대본, 구성, 각색, 윤색, 작사, 작곡, 편곡 (no 연출).",
  "- crew: 연출, 총연출, 조연출, 프로듀서, 예술감독, 음악감독, 안무, 무대/조명/음향/의상/분장/소품/영상디자인, 무대감독 등 (no 작가/작곡).",
  '- cast: ALWAYS "배역명:배우명" when role is shown; bare actor names only if no role is shown. Include concert/gala headliners.',
  "- organizer: 주최, 주관, 기획, 제작, 후원 organizations.",
  'Use "없음" if a category has no info in the image(s). Omit empty roles. Ignore synopsis, reviews, discounts, and notices.',
].join("\n");

function parseIntFlag(args: string[], flag: string, fallback: number): number {
  const idx = args.indexOf(flag);
  if (idx === -1) return fallback;
  const raw = args[idx + 1];
  if (!raw || !/^\d+$/.test(raw)) {
    throw new Error(`Invalid integer for ${flag}: ${raw ?? "(missing)"}`);
  }
  return Number.parseInt(raw, 10);
}

function parseStrFlag(args: string[], flag: string, fallback: string): string {
  const idx = args.indexOf(flag);
  return idx === -1 ? fallback : (args[idx + 1] ?? fallback);
}

function normalizeField(val: unknown): string {
  const s = String(val ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s || /^(-|null|none|n\/a|해당없음|해당\s*없음|정보\s*없음)$/i.test(s)) return "없음";
  return s;
}

function loadDoneIds(outPath: string): Set<string> {
  const done = new Set<string>();
  if (!existsSync(outPath)) return done;
  for (const line of readFileSync(outPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as { mt20Id?: string };
      if (rec.mt20Id) done.add(rec.mt20Id);
    } catch {
      // Ignore partial line if previous run was interrupted mid-write
    }
  }
  return done;
}

function loadTargets(dbPath: string, confThreshold: number, idsFile?: string): TargetRow[] {
  const db = new Database(dbPath, { readonly: true });
  try {
    let filterIds: Set<string> | null = null;
    if (idsFile) {
      filterIds = new Set(
        readFileSync(idsFile, "utf8")
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean),
      );
    }

    const rows = db
      .query(
        `
        SELECT p.mt20Id, p.title, p.ocr_confidence, i.url, i.kind
        FROM performances p
        JOIN ocr_images i ON i.mt20Id = p.mt20Id
        WHERE p.ocr_status = 'done'
          AND (? = 1 OR p.ocr_confidence IS NULL OR p.ocr_confidence < ?)
        ORDER BY CASE WHEN p.ocr_confidence IS NULL THEN 0 ELSE p.ocr_confidence END ASC,
                 p.mt20Id ASC,
                 CASE WHEN i.kind = 'styurl' THEN 0 ELSE 1 END ASC
        `,
      )
      .all(filterIds ? 1 : 0, confThreshold) as {
      mt20Id: string;
      title: string;
      ocr_confidence: number | null;
      url: string;
      kind: string;
    }[];

    const byId = new Map<string, TargetRow>();
    for (const r of rows) {
      if (filterIds && !filterIds.has(r.mt20Id)) continue;
      let target = byId.get(r.mt20Id);
      if (!target) {
        target = { mt20Id: r.mt20Id, title: r.title, ocr_confidence: r.ocr_confidence, images: [] };
        byId.set(r.mt20Id, target);
      }
      if (target.images.length < MAX_IMAGES_PER_ROW) {
        target.images.push({ url: r.url, kind: r.kind });
      }
    }
    return Array.from(byId.values());
  } finally {
    db.close();
  }
}

function applyJsonlToDb(dbPath: string, outPath: string): void {
  if (!existsSync(outPath)) {
    throw new Error(`Results file not found: ${outPath}`);
  }
  const records = new Map<string, VlmResultRecord>();
  for (const line of readFileSync(outPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const rec = JSON.parse(trimmed) as VlmResultRecord;
    if (rec.mt20Id) records.set(rec.mt20Id, rec);
  }

  const db = new Database(dbPath);
  db.exec("PRAGMA busy_timeout = 10000;");
  const stmt = db.query(`
    UPDATE performances
    SET ocr_creator = ?,
        ocr_crew = ?,
        ocr_cast = ?,
        ocr_organizer = ?,
        ocr_extract_model = ?
    WHERE mt20Id = ?
  `);
  const tx = db.transaction((items: VlmResultRecord[]) => {
    for (const r of items) {
      const normalized = normalizeLlmCredits({
        ocr_creator: r.ocr_creator,
        ocr_crew: r.ocr_crew,
        ocr_cast: r.ocr_cast,
        ocr_organizer: r.ocr_organizer,
      });
      stmt.run(
        normalized.ocr_creator,
        normalized.ocr_crew,
        normalized.ocr_cast,
        normalized.ocr_organizer,
        `vlm:${r.provider}:${r.model}`,
        r.mt20Id,
      );
    }
  });
  tx(Array.from(records.values()));
  db.close();
  console.log(`Applied ${records.size} VLM fallback records to ${dbPath}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const outPath = resolve(parseStrFlag(args, "--out", DEFAULT_OUT));

  if (args.includes("--apply")) {
    applyJsonlToDb(DB_PATH, outPath);
    return;
  }

  const perProvider = parseIntFlag(args, "--per-provider", 2);
  const limit = parseIntFlag(args, "--limit", 0);
  const confRaw = parseStrFlag(args, "--max-conf", "0.60");
  const confThreshold = Number.parseFloat(confRaw);
  if (!Number.isFinite(confThreshold) || confThreshold <= 0 || confThreshold > 1) {
    throw new Error(`Invalid --max-conf: ${confRaw}`);
  }
  const idsFile = args.includes("--ids-file") ? resolve(parseStrFlag(args, "--ids-file", "")) : undefined;
  const providers = parseVlmProviders(parseStrFlag(args, "--providers", "luna,haiku,helium"));

  mkdirSync(TMP_DIR, { recursive: true });
  writeFileSync(SCHEMA_PATH, SCHEMA_STR);

  const doneIds = loadDoneIds(outPath);
  const allTargets = loadTargets(DB_PATH, confThreshold, idsFile);
  let pending = allTargets.filter((t) => !doneIds.has(t.mt20Id));
  if (limit > 0) pending = pending.slice(0, limit);

  console.log(
    `VLM fallback: totalTargets=${allTargets.length}, alreadyDone=${doneIds.size}, pending=${pending.length}, providers=${providers.join(",")} (x${perProvider} each)`,
  );
  if (pending.length === 0) return;

  const startMs = Date.now();
  try {
    const summary = await runVlmWorkStealingQueue({
      items: pending,
      providers,
      perProvider,
      processItem: async (target, provider) => {
        const t0 = performance.now();
        let imagePaths: string[] = [];
        try {
          imagePaths = await downloadVlmImages(target.mt20Id, target.images, TMP_DIR);
          if (imagePaths.length === 0) {
            const rec: VlmResultRecord = {
              mt20Id: target.mt20Id,
              provider,
              model: VLM_PROVIDER_SPECS[provider].model,
              ocr_creator: "없음",
              ocr_crew: "없음",
              ocr_cast: "없음",
              ocr_organizer: "없음",
              elapsedMs: Math.round(performance.now() - t0),
              imageCount: 0,
              at: new Date().toISOString(),
            };
            appendFileSync(outPath, `${JSON.stringify(rec)}\n`);
            return;
          }

          const fileList = imagePaths.map((p, idx) => `${idx + 1}. ${p}`).join("\n");
          const raw = (await callVlmProvider({
            provider,
            mt20Id: target.mt20Id,
            imagePaths,
            codexPrompt: `Performance: ${target.title} (${target.mt20Id})\n${CORE_RULES}`,
            filePrompt: `Performance: ${target.title} (${target.mt20Id})\nRead all image file(s) below and extract credits:\n${fileList}\n\n${CORE_RULES}`,
            schemaPath: SCHEMA_PATH,
            schemaStr: SCHEMA_STR,
            tmpDir: TMP_DIR,
            timeoutMs: CALL_TIMEOUT_MS,
          })) as { creator?: unknown; crew?: unknown; cast?: unknown; organizer?: unknown };

          const normalized = normalizeLlmCredits({
            ocr_creator: normalizeField(raw.creator),
            ocr_crew: normalizeField(raw.crew),
            ocr_cast: normalizeField(raw.cast),
            ocr_organizer: normalizeField(raw.organizer),
          });
          const rec: VlmResultRecord = {
            mt20Id: target.mt20Id,
            provider,
            model: VLM_PROVIDER_SPECS[provider].model,
            ...normalized,
            elapsedMs: Math.round(performance.now() - t0),
            imageCount: imagePaths.length,
            at: new Date().toISOString(),
          };
          appendFileSync(outPath, `${JSON.stringify(rec)}\n`);
        } finally {
          cleanupFiles(imagePaths);
        }
      },
      onError: (target, provider, workerIdx, attempt, err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[${provider}#${workerIdx}] ${target.mt20Id} failed (attempt ${attempt}): ${msg.slice(0, 200)}`);
      },
      onProviderPaused: (provider, consecutiveErr) => {
        console.error(`[${provider}] paused after ${consecutiveErr} consecutive errors`);
      },
      onProgress: (completed, total, permanentFailed, stats) => {
        if (completed % 10 === 0 || completed === total) {
          const wallAvg = Math.round((Date.now() - startMs) / completed);
          const providerSummary = providers.map((p) => `${p}=${stats[p].ok}/${stats[p].err}`).join(", ");
          console.log(
            `  vlm ${completed}/${total} (wall ${wallAvg}ms/row, failed=${permanentFailed}, ${providerSummary})`,
          );
        }
      },
    });

    const providerSummary = providers.map((p) => `${p}=${summary.stats[p].ok}/${summary.stats[p].err}`).join(", ");
    console.log(
      `VLM fallback finished: completed=${summary.completed}/${pending.length}, permanentFailed=${summary.permanentFailed}, ${providerSummary}`,
    );
    if (summary.permanentFailed > 0) {
      process.exitCode = 1;
    }
  } finally {
    try {
      rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {
      // Best-effort temp directory cleanup
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
