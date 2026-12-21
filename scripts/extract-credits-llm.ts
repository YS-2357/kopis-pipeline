import { parseArgs } from "node:util";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";
import { DEFAULT_LLM_MODEL, extractCreditsWithOllama } from "../src/ocr/extract-llm";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    limit: { type: "string" },
    concurrency: { type: "string", default: process.env.OLLAMA_CONCURRENCY ?? "1" },
    "max-seconds": { type: "string" },
    force: { type: "boolean", default: false },
    model: { type: "string", default: DEFAULT_LLM_MODEL },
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
const MODEL = values.model!;

async function main() {
  const db = openStore(values.db);
  const limitSql = LIMIT != null ? `LIMIT ${LIMIT}` : "";
  const whereModel = values.force ? "" : "AND (ocr_extract_model = '' OR ocr_extract_model IS NULL)";

  const targets = db
    .query(
      `SELECT mt20Id, title FROM performances
       WHERE ocr_status = 'done' ${whereModel}
       ORDER BY rowid
       ${limitSql}`,
    )
    .all() as { mt20Id: string; title: string }[];

  console.log(
    `Extracting 4 credit columns with ${MODEL} on ${targets.length} OCR'd rows (concurrency=${CONCURRENCY})...`,
  );

  const imgStmt = db.prepare(
    "SELECT kind, ocr_text FROM ocr_images WHERE mt20Id = $mt20Id ORDER BY CASE kind WHEN 'poster' THEN 0 ELSE 1 END, rowid",
  );
  const updateStmt = db.prepare(`
    UPDATE performances
    SET ocr_creator = $creator,
        ocr_crew = $crew,
        ocr_cast = $cast,
        ocr_organizer = $organizer,
        ocr_extract_model = $model
    WHERE mt20Id = $mt20Id
  `);

  const wallStart = performance.now();
  let totalMs = 0;
  let count = 0;
  let errorCount = 0;
  let cursor = 0;

  async function processRow(row: { mt20Id: string; title: string }) {
    const imgs = imgStmt.all({ $mt20Id: row.mt20Id }) as { kind: string; ocr_text: string }[];
    const combined = imgs
      .map((im, i) => `[${im.kind} #${i + 1}]\n${im.ocr_text}`)
      .join("\n\n")
      .trim();

    try {
      const res = await extractCreditsWithOllama(combined, { model: MODEL });
      updateStmt.run({
        $mt20Id: row.mt20Id,
        $creator: res.ocr_creator,
        $crew: res.ocr_crew,
        $cast: res.ocr_cast,
        $organizer: res.ocr_organizer,
        $model: MODEL,
      });
      totalMs += res.elapsedMs;
      count += 1;
      if (count % 10 === 0 || count === targets.length) {
        const wallAvg = Math.round((performance.now() - wallStart) / count);
        console.log(`  extracted ${count}/${targets.length} (wall avg ${wallAvg}ms/row, errors=${errorCount})`);
      }
    } catch (err) {
      errorCount += 1;
      console.error(`  [ERROR] extract ${row.mt20Id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, targets.length) }, async () => {
    while (cursor < targets.length) {
      if (DEADLINE != null && Date.now() >= DEADLINE) break;
      const idx = cursor++;
      await processRow(targets[idx]!);
    }
  });
  await Promise.all(workers);

  const wallSec = (performance.now() - wallStart) / 1000;
  const wallAvgMs = count ? Math.round((wallSec * 1000) / count) : 0;
  console.log(
    `Done: ${count} rows, ${errorCount} errors in ${wallSec.toFixed(1)}s (wall avg ${wallAvgMs}ms/row, sum=${(totalMs / 1000).toFixed(1)}s, est 21.7k rows = ${((wallAvgMs * 21764) / 1000 / 3600).toFixed(1)} hr)`,
  );
  if (errorCount > 0) process.exitCode = 1;
  db.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
