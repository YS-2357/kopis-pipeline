import { parseArgs } from "node:util";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";
import { DEFAULT_LLM_MODEL, extractCreditsWithOllama } from "../src/ocr/extract-llm";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    limit: { type: "string" },
    force: { type: "boolean", default: false },
    model: { type: "string", default: DEFAULT_LLM_MODEL },
    db: { type: "string", default: DEFAULT_DB_PATH },
  },
});

const LIMIT = values.limit ? Number(values.limit) : null;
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

  console.log(`Extracting 4 credit columns with ${MODEL} on ${targets.length} OCR'd rows...`);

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

  let totalMs = 0;
  let count = 0;

  for (const row of targets) {
    const imgs = imgStmt.all({ $mt20Id: row.mt20Id }) as { kind: string; ocr_text: string }[];
    const combined = imgs
      .map((im, i) => `[${im.kind} #${i + 1}]\n${im.ocr_text}`)
      .join("\n\n")
      .trim();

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
    if (count % 5 === 0 || count === targets.length) {
      const avg = Math.round(totalMs / count);
      console.log(`  extracted ${count}/${targets.length} (avg ${avg}ms/row)`);
    }
  }

  const avgMs = count ? Math.round(totalMs / count) : 0;
  console.log(
    `Done: ${count} rows in ${(totalMs / 1000).toFixed(1)}s (avg ${avgMs}ms/row, est 21.7k rows = ${((avgMs * 21764) / 1000 / 3600).toFixed(1)} hr)`,
  );
  db.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
