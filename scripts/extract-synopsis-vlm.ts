import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";
import { SYNOPSIS_TARGET_WHERE_SQL } from "../src/data/synopsis-target";
import {
  buildSynopsisPromptRules,
  normalizeSynopsisEntries,
  renormalizeSynopsisText,
  type RawSynopsisEntry,
} from "../src/ocr/normalize-synopsis";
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
  criteria: string;
  ocrText: string;
  images: { url: string; kind: string }[];
}

interface SynopsisResultRecord {
  mt20Id: string;
  provider: VlmProvider;
  model: string;
  ocr_synopsis: string;
  discoveredLabels: string[];
  elapsedMs: number;
  imageCount: number;
  at: string;
}

const DEFAULT_OUT = resolve("data/work/synopsis-vlm-results.jsonl");
const TMP_DIR = resolve("data/work/tmp-synopsis-vlm");
const SCHEMA_PATH = resolve(TMP_DIR, "schema.json");
const DEFAULT_MAX_IMAGES = 8;
const DEFAULT_MAX_OCR_CHARS = 8000;
const DEFAULT_TIMEOUT_MS = 120_000;

const SCHEMA = {
  type: "object",
  properties: {
    entries: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          text: { type: "string" },
        },
        required: ["label", "text"],
        additionalProperties: false,
      },
    },
    new_labels: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["entries", "new_labels"],
  additionalProperties: false,
};
const SCHEMA_STR = JSON.stringify(SCHEMA);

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

function loadRecords(outPath: string): Map<string, SynopsisResultRecord> {
  const map = new Map<string, SynopsisResultRecord>();
  if (!existsSync(outPath)) return map;
  for (const line of readFileSync(outPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as SynopsisResultRecord;
      if (rec.mt20Id) map.set(rec.mt20Id, rec);
    } catch {
      // Ignore partial trailing line if interrupted mid-write
    }
  }
  return map;
}

function clipOcrText(text: string, maxChars: number): string {
  const t = text.trim();
  if (t.length <= maxChars) return t;
  const head = Math.floor(maxChars * 0.6);
  const tail = maxChars - head;
  return `${t.slice(0, head)}\n...\n${t.slice(-tail)}`;
}

function loadTargets(dbPath: string, maxImages: number, maxOcrChars: number, idsFile?: string): TargetRow[] {
  const db = openStore(dbPath);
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
        SELECT p.mt20Id, p.title, p.Criteria, i.url, i.kind, i.ocr_text
        FROM performances p
        LEFT JOIN ocr_images i ON i.mt20Id = p.mt20Id
        WHERE ${SYNOPSIS_TARGET_WHERE_SQL}
        ORDER BY p.rowid ASC,
                 CASE WHEN i.kind = 'styurl' THEN 0 ELSE 1 END ASC
        `,
      )
      .all() as {
      mt20Id: string;
      title: string;
      Criteria: string;
      url: string | null;
      kind: string | null;
      ocr_text: string | null;
    }[];

    const byId = new Map<string, { row: TargetRow; ocrParts: string[] }>();
    for (const r of rows) {
      if (filterIds && !filterIds.has(r.mt20Id)) continue;
      let entry = byId.get(r.mt20Id);
      if (!entry) {
        entry = {
          row: {
            mt20Id: r.mt20Id,
            title: r.title,
            criteria: r.Criteria,
            ocrText: "",
            images: [],
          },
          ocrParts: [],
        };
        byId.set(r.mt20Id, entry);
      }
      if (r.url && entry.row.images.length < maxImages) {
        entry.row.images.push({ url: r.url, kind: r.kind ?? "styurl" });
      }
      if (r.ocr_text && r.ocr_text.trim()) {
        entry.ocrParts.push(r.ocr_text.trim());
      }
    }

    return Array.from(byId.values()).map(({ row, ocrParts }) => {
      row.ocrText = clipOcrText(ocrParts.join("\n---\n"), maxOcrChars);
      return row;
    });
  } finally {
    db.close();
  }
}

function parseProviderPayload(raw: unknown, provider: VlmProvider): { entries: RawSynopsisEntry[]; new_labels: string[] } {
  if (!raw || typeof raw !== "object") {
    throw new Error(`${provider} returned non-object payload`);
  }
  const obj = raw as Record<string, unknown>;
  const entries = Array.isArray(obj.entries) ? (obj.entries as RawSynopsisEntry[]) : [];
  const new_labels = Array.isArray(obj.new_labels) ? (obj.new_labels as string[]) : [];
  return { entries, new_labels };
}

function applyJsonlToDb(dbPath: string, outPath: string): void {
  if (!existsSync(outPath)) {
    throw new Error(`Results file not found: ${outPath}`);
  }
  const records = loadRecords(outPath);
  const db = openStore(dbPath);
  db.exec("PRAGMA busy_timeout = 10000;");
  const stmt = db.query(`
    UPDATE performances
    SET ocr_synopsis = ?,
        ocr_synopsis_model = ?
    WHERE mt20Id = ?
  `);
  const tx = db.transaction((items: SynopsisResultRecord[]) => {
    for (const r of items) {
      const upgraded = renormalizeSynopsisText(r.ocr_synopsis);
      stmt.run(upgraded.ocr_synopsis, `vlm:${r.provider}:${r.model}`, r.mt20Id);
    }
  });
  tx(Array.from(records.values()));
  db.close();
  console.log(`Applied ${records.size} synopsis VLM records to ${dbPath}`);
}

function printReport(outPath: string): void {
  const records = Array.from(loadRecords(outPath).values());
  const byProvider: Record<string, { n: number; ms: number }> = {};
  const labelCounts = new Map<string, number>();
  const discoveredCounts = new Map<string, number>();
  let emptyCount = 0;

  for (const r of records) {
    byProvider[r.provider] ??= { n: 0, ms: 0 };
    byProvider[r.provider]!.n++;
    byProvider[r.provider]!.ms += r.elapsedMs;
    const upgraded = renormalizeSynopsisText(r.ocr_synopsis);
    if (upgraded.ocr_synopsis === "없음") {
      emptyCount++;
    } else {
      for (const entry of upgraded.entries) {
        labelCounts.set(entry.label, (labelCounts.get(entry.label) ?? 0) + 1);
      }
    }
    for (const lbl of upgraded.discoveredLabels) {
      discoveredCounts.set(lbl, (discoveredCounts.get(lbl) ?? 0) + 1);
    }
  }

  console.log(
    `Synopsis report (${outPath}): total=${records.length}, none=${emptyCount} (${records.length ? ((emptyCount / records.length) * 100).toFixed(1) : "0.0"}%)`,
  );
  for (const [p, s] of Object.entries(byProvider)) {
    console.log(`  provider=${p}: n=${s.n}, avg=${Math.round(s.ms / Math.max(1, s.n))}ms`);
  }
  console.log(
    "  labels:",
    Array.from(labelCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k}=${v}`)
      .join(", ") || "(none)",
  );
  console.log(
    "  discovered_new_labels:",
    Array.from(discoveredCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k}=${v}`)
      .join(", ") || "(none)",
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dbPath = resolve(parseStrFlag(args, "--db", DEFAULT_DB_PATH));
  const outPath = resolve(parseStrFlag(args, "--out", DEFAULT_OUT));

  if (args.includes("--apply")) {
    applyJsonlToDb(dbPath, outPath);
    return;
  }
  if (args.includes("--report")) {
    printReport(outPath);
    return;
  }

  const perProvider = parseIntFlag(args, "--per-provider", 6);
  const limit = parseIntFlag(args, "--limit", 0);
  const maxImages = parseIntFlag(args, "--max-images", DEFAULT_MAX_IMAGES);
  const maxOcrChars = parseIntFlag(args, "--max-ocr-chars", DEFAULT_MAX_OCR_CHARS);
  const timeoutMs = parseIntFlag(args, "--timeout-ms", DEFAULT_TIMEOUT_MS);
  const idsFile = args.includes("--ids-file") ? resolve(parseStrFlag(args, "--ids-file", "")) : undefined;
  const providers = parseVlmProviders(parseStrFlag(args, "--providers", "luna,helium,sonnet"));

  mkdirSync(TMP_DIR, { recursive: true });
  writeFileSync(SCHEMA_PATH, SCHEMA_STR);

  const doneMap = loadRecords(outPath);
  const allTargets = loadTargets(dbPath, maxImages, maxOcrChars, idsFile);
  let pending = allTargets.filter((t) => !doneMap.has(t.mt20Id));
  if (limit > 0) pending = pending.slice(0, limit);

  console.log(
    `Synopsis VLM: totalTargets=${allTargets.length}, alreadyDone=${doneMap.size}, pending=${pending.length}, providers=${providers.join(",")} (x${perProvider} each = ${providers.length * perProvider} workers)`,
  );
  if (pending.length === 0) return;

  const rules = buildSynopsisPromptRules();
  const discoveredGlobal = new Map<string, number>();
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
          if (imagePaths.length === 0 && !target.ocrText) {
            const rec: SynopsisResultRecord = {
              mt20Id: target.mt20Id,
              provider,
              model: VLM_PROVIDER_SPECS[provider].model,
              ocr_synopsis: "없음",
              discoveredLabels: [],
              elapsedMs: Math.round(performance.now() - t0),
              imageCount: 0,
              at: new Date().toISOString(),
            };
            appendFileSync(outPath, `${JSON.stringify(rec)}\n`);
            return;
          }

          const ocrSection = target.ocrText
            ? `\nExisting Apple Vision OCR text (may have OCR typos or miss stylized poster copy; verify against images):\n"""\n${target.ocrText}\n"""`
            : "\nExisting Apple Vision OCR text: (empty)";
          const fileList =
            imagePaths.length > 0
              ? `Read all image file(s) below and extract synopsis/descriptive text:\n${imagePaths.map((p, idx) => `${idx + 1}. ${p}`).join("\n")}`
              : "No image files downloaded; use the OCR text below.";

          const rawObj = await callVlmProvider({
            provider,
            mt20Id: target.mt20Id,
            imagePaths,
            codexPrompt: `Performance: ${target.title} (${target.mt20Id})\n${rules}${ocrSection}`,
            filePrompt: `Performance: ${target.title} (${target.mt20Id})\n${fileList}\n\n${rules}${ocrSection}`,
            schemaPath: SCHEMA_PATH,
            schemaStr: SCHEMA_STR,
            tmpDir: TMP_DIR,
            timeoutMs,
          });
          const raw = parseProviderPayload(rawObj, provider);
          const normalized = normalizeSynopsisEntries(raw.entries, raw.new_labels);
          for (const lbl of normalized.discoveredLabels) {
            discoveredGlobal.set(lbl, (discoveredGlobal.get(lbl) ?? 0) + 1);
          }

          const rec: SynopsisResultRecord = {
            mt20Id: target.mt20Id,
            provider,
            model: VLM_PROVIDER_SPECS[provider].model,
            ocr_synopsis: normalized.ocr_synopsis,
            discoveredLabels: normalized.discoveredLabels,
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
          const newLbls = Array.from(discoveredGlobal.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([k, v]) => `${k}(${v})`)
            .join(",");
          console.log(
            `  synopsis ${completed}/${total} (wall ${wallAvg}ms/row, failed=${permanentFailed}, ${providerSummary}${newLbls ? `, newLabels=${newLbls}` : ""})`,
          );
        }
      },
    });

    const providerSummary = providers.map((p) => `${p}=${summary.stats[p].ok}/${summary.stats[p].err}`).join(", ");
    console.log(
      `Synopsis VLM finished: completed=${summary.completed}/${pending.length}, permanentFailed=${summary.permanentFailed}, ${providerSummary}`,
    );
    printReport(outPath);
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
