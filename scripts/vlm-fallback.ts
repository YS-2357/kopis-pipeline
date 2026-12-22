import { Database } from "bun:sqlite";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeLlmCredits } from "../src/ocr/normalize-credits";

type Provider = "luna" | "haiku" | "helium";

interface TargetRow {
  mt20Id: string;
  title: string;
  ocr_confidence: number | null;
  images: { url: string; kind: string }[];
}

interface VlmResultRecord {
  mt20Id: string;
  provider: Provider;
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

const PROVIDER_MODELS: Record<Provider, string> = {
  luna: "gpt-6-luna",
  haiku: "haiku",
  helium: "gemini-helium-low",
};

const CORE_RULES = [
  "Extract Korean musical credits strictly from the image(s). Do NOT guess or use outside knowledge.",
  'Format each item as "역할:이름" comma-separated on one line.',
  '- creator: 원작, 극본, 극작, 작가, 대본, 구성, 각색, 윤색, 작사, 작곡, 편곡 (no 연출).',
  '- crew: 연출, 총연출, 조연출, 프로듀서, 예술감독, 음악감독, 안무, 무대/조명/음향/의상/분장/소품/영상디자인, 무대감독 등 (no 작가/작곡).',
  '- cast: ALWAYS "배역명:배우명" when role is shown; bare actor names only if no role is shown. Include concert/gala headliners.',
  '- organizer: 주최, 주관, 기획, 제작, 후원 organizations.',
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

async function downloadImages(target: TargetRow): Promise<string[]> {
  const paths: string[] = [];
  for (let i = 0; i < target.images.length; i++) {
    const img = target.images[i]!;
    const extMatch = img.url.match(/\.(jpg|jpeg|png|webp|gif)(?:\?|$)/i);
    const ext = extMatch ? extMatch[1]!.toLowerCase() : "jpg";
    const filePath = resolve(TMP_DIR, `${target.mt20Id}_${i}.${ext}`);
    try {
      const res = await fetch(img.url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) continue;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength < 512) continue;
      writeFileSync(filePath, buf);
      paths.push(filePath);
    } catch {
      // Skip broken image; proceed with remaining images for this row
    }
  }
  return paths;
}

function cleanupFiles(paths: string[]): void {
  for (const p of paths) {
    try {
      if (existsSync(p)) rmSync(p, { force: true });
    } catch {
      // Best-effort cleanup
    }
  }
}

async function runSubprocess(
  cmd: string[],
  timeoutMs: number,
  stdinText?: string,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(cmd, {
    stdout: "pipe",
    stderr: "pipe",
    stdin: stdinText !== undefined ? new Response(stdinText) : "ignore",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // Already exited
    }
  }, timeoutMs);

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  if (timedOut) {
    throw new Error(`Timeout after ${timeoutMs}ms: ${cmd[0]}`);
  }
  return { stdout, stderr, exitCode };
}

async function callProvider(
  provider: Provider,
  mt20Id: string,
  title: string,
  imagePaths: string[],
): Promise<{ creator: string; crew: string; cast: string; organizer: string }> {
  if (provider === "luna") {
    const outFile = resolve(TMP_DIR, `luna_${mt20Id}_${Date.now()}.json`);
    const cmd = [
      "codex",
      "exec",
      "-m",
      PROVIDER_MODELS.luna,
      "--ephemeral",
      "--sandbox",
      "read-only",
      "--output-schema",
      SCHEMA_PATH,
      "-o",
      outFile,
    ];
    for (const p of imagePaths) {
      cmd.push("-i", p);
    }
    cmd.push("--", "-");
    const lunaPrompt = `Performance: ${title} (${mt20Id})\n${CORE_RULES}`;
    try {
      const { exitCode, stderr } = await runSubprocess(cmd, CALL_TIMEOUT_MS, lunaPrompt);
      if (exitCode !== 0 || !existsSync(outFile)) {
        throw new Error(`luna exit=${exitCode}: ${stderr.slice(-300)}`);
      }
      return JSON.parse(readFileSync(outFile, "utf8")) as {
        creator: string;
        crew: string;
        cast: string;
        organizer: string;
      };
    } finally {
      cleanupFiles([outFile]);
    }
  }

  const fileList = imagePaths.map((p, idx) => `${idx + 1}. ${p}`).join("\n");
  const prompt = `Performance: ${title} (${mt20Id})\nRead all image file(s) below and extract credits:\n${fileList}\n\n${CORE_RULES}`;

  if (provider === "haiku") {
    const cmd = [
      "claude",
      "-p",
      "--model",
      PROVIDER_MODELS.haiku,
      "--effort",
      "low",
      "--no-session-persistence",
      "--output-format",
      "json",
      "--json-schema",
      SCHEMA_STR,
      "--allowedTools",
      "Read",
      "--",
      prompt,
    ];
    const { exitCode, stdout, stderr } = await runSubprocess(cmd, CALL_TIMEOUT_MS);
    if (exitCode !== 0) {
      throw new Error(`haiku exit=${exitCode}: ${(stderr || stdout).slice(-300)}`);
    }
    const parsed = JSON.parse(stdout) as { structured_output?: Record<string, unknown>; result?: string };
    const data = parsed.structured_output ?? (parsed.result ? (JSON.parse(parsed.result) as Record<string, unknown>) : null);
    if (!data) throw new Error(`haiku missing structured_output: ${stdout.slice(0, 300)}`);
    return data as { creator: string; crew: string; cast: string; organizer: string };
  }

  // helium (agy)
  const cmd = [
    "agy",
    "--model",
    PROVIDER_MODELS.helium,
    "--effort",
    "low",
    "--output-format",
    "json",
    "--json-schema",
    SCHEMA_PATH,
    "--disable-slash-commands",
    "--dangerously-skip-permissions",
    "--print-timeout",
    "80s",
    "-p",
    prompt,
  ];
  const { exitCode, stdout, stderr } = await runSubprocess(cmd, CALL_TIMEOUT_MS);
  if (exitCode !== 0) {
    throw new Error(`helium exit=${exitCode}: ${(stderr || stdout).slice(-300)}`);
  }
  const parsed = JSON.parse(stdout) as { structured_output?: Record<string, unknown>; response?: string };
  const data = parsed.structured_output ?? (parsed.response ? (JSON.parse(parsed.response) as Record<string, unknown>) : null);
  if (!data) throw new Error(`helium missing structured_output: ${stdout.slice(0, 300)}`);
  return data as { creator: string; crew: string; cast: string; organizer: string };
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
  const providers = parseStrFlag(args, "--providers", "luna,haiku,helium")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is Provider => s === "luna" || s === "haiku" || s === "helium");
  if (providers.length === 0) {
    throw new Error("No valid providers specified");
  }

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

  interface QueueItem {
    target: TargetRow;
    failedProviders: Set<Provider>;
    attempts: number;
  }
  const queue: QueueItem[] = pending.map((target) => ({
    target,
    failedProviders: new Set(),
    attempts: 0,
  }));

  const stats: Record<Provider, { ok: number; err: number; consecutiveErr: number; paused: boolean }> = {
    luna: { ok: 0, err: 0, consecutiveErr: 0, paused: false },
    haiku: { ok: 0, err: 0, consecutiveErr: 0, paused: false },
    helium: { ok: 0, err: 0, consecutiveErr: 0, paused: false },
  };
  let completed = 0;
  let permanentFailed = 0;
  const startMs = Date.now();

  function popForProvider(provider: Provider): QueueItem | null {
    const idx = queue.findIndex((item) => !item.failedProviders.has(provider));
    if (idx === -1) return null;
    return queue.splice(idx, 1)[0]!;
  }

  async function worker(provider: Provider, workerIdx: number): Promise<void> {
    while (true) {
      if (stats[provider].paused) return;
      const item = popForProvider(provider);
      if (!item) {
        // Wait briefly in case another provider fails and re-queues an item
        if (queue.length === 0) return;
        await Bun.sleep(500);
        if (queue.every((q) => q.failedProviders.has(provider))) return;
        continue;
      }

      const t0 = performance.now();
      let imagePaths: string[] = [];
      try {
        imagePaths = await downloadImages(item.target);
        if (imagePaths.length === 0) {
          const rec: VlmResultRecord = {
            mt20Id: item.target.mt20Id,
            provider,
            model: PROVIDER_MODELS[provider],
            ocr_creator: "없음",
            ocr_crew: "없음",
            ocr_cast: "없음",
            ocr_organizer: "없음",
            elapsedMs: Math.round(performance.now() - t0),
            imageCount: 0,
            at: new Date().toISOString(),
          };
          appendFileSync(outPath, `${JSON.stringify(rec)}\n`);
          completed++;
          stats[provider].ok++;
          stats[provider].consecutiveErr = 0;
          continue;
        }

        const raw = await callProvider(provider, item.target.mt20Id, item.target.title, imagePaths);
        const normalized = normalizeLlmCredits({
          ocr_creator: normalizeField(raw.creator),
          ocr_crew: normalizeField(raw.crew),
          ocr_cast: normalizeField(raw.cast),
          ocr_organizer: normalizeField(raw.organizer),
        });
        const rec: VlmResultRecord = {
          mt20Id: item.target.mt20Id,
          provider,
          model: PROVIDER_MODELS[provider],
          ...normalized,
          elapsedMs: Math.round(performance.now() - t0),
          imageCount: imagePaths.length,
          at: new Date().toISOString(),
        };
        appendFileSync(outPath, `${JSON.stringify(rec)}\n`);
        completed++;
        stats[provider].ok++;
        stats[provider].consecutiveErr = 0;

        if (completed % 10 === 0 || completed === pending.length) {
          const wallAvg = Math.round((Date.now() - startMs) / completed);
          console.log(
            `  vlm ${completed}/${pending.length} (wall ${wallAvg}ms/row, failed=${permanentFailed}, luna=${stats.luna.ok}/${stats.luna.err}, haiku=${stats.haiku.ok}/${stats.haiku.err}, helium=${stats.helium.ok}/${stats.helium.err})`,
          );
        }
      } catch (err) {
        stats[provider].err++;
        stats[provider].consecutiveErr++;
        item.failedProviders.add(provider);
        item.attempts++;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[${provider}#${workerIdx}] ${item.target.mt20Id} failed (attempt ${item.attempts}): ${msg.slice(0, 200)}`);
        if (stats[provider].consecutiveErr >= 5) {
          stats[provider].paused = true;
          console.error(`[${provider}] paused after 5 consecutive errors`);
        }
        if (item.attempts < providers.length) {
          queue.push(item);
        } else {
          permanentFailed++;
        }
      } finally {
        cleanupFiles(imagePaths);
      }
    }
  }

  const workers: Promise<void>[] = [];
  for (const provider of providers) {
    for (let i = 0; i < perProvider; i++) {
      workers.push(worker(provider, i + 1));
    }
  }
  await Promise.all(workers);

  console.log(
    `VLM fallback finished: completed=${completed}/${pending.length}, permanentFailed=${permanentFailed}, luna=${stats.luna.ok}/${stats.luna.err}, haiku=${stats.haiku.ok}/${stats.haiku.err}, helium=${stats.helium.ok}/${stats.helium.err}`,
  );
  if (permanentFailed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
