import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_XLSX_PATH, ORIGINAL_COLUMNS } from "../src/data/snapshot";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";
import { SYNOPSIS_TARGET_WHERE_SQL } from "../src/data/synopsis-target";
import { writeCsv, writeXlsx } from "../src/data/table-file";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    "only-processed": { type: "boolean", default: false },
    "only-changed": { type: "boolean", default: false },
    "only-synopsis-target": { type: "boolean", default: false },
    "sheet-name": { type: "string", default: "kopis_enriched" },
    "out-dir": { type: "string", default: resolve(import.meta.dir, "../data/work/export") },
    prefix: { type: "string", default: "kopis_musical_enriched" },
    db: { type: "string", default: DEFAULT_DB_PATH },
  },
});

const ADDED_COLUMNS = [
  "row_source",
  "api_updated_at",
  "api_diff_fields",
  "needs_review",
  "ocr_creator",
  "ocr_crew",
  "ocr_cast",
  "ocr_organizer",
  "ocr_confidence",
  "ocr_engine",
  "ocr_extract_model",
  "ocr_synopsis",
  "ocr_synopsis_model",
] as const;

const ALL_COLUMNS = [...ORIGINAL_COLUMNS, ...ADDED_COLUMNS];
async function main() {
  const db = openStore(values.db);
  const where = values["only-synopsis-target"]
    ? `WHERE ${SYNOPSIS_TARGET_WHERE_SQL}`
    : values["only-changed"]
      ? "WHERE row_source = 'incremental' OR api_diff_fields != '' OR ocr_extract_model != ''"
      : values["only-processed"]
        ? "WHERE api_synced_at IS NOT NULL"
        : "";
  const rows = db
    .query(`SELECT * FROM performances ${where} ORDER BY rowid`)
    .all() as Record<string, unknown>[];

  mkdirSync(values["out-dir"]!, { recursive: true });
  const csvPath = join(values["out-dir"]!, `${values.prefix}.csv`);
  const xlsxPath = join(values["out-dir"]!, `${values.prefix}.xlsx`);

  if (resolve(xlsxPath) === resolve(DEFAULT_XLSX_PATH)) {
    throw new Error(`Refusing to overwrite snapshot workbook: ${xlsxPath}`);
  }

  writeCsv(csvPath, { columns: ALL_COLUMNS, rows });
  // Write a fresh standalone workbook/sheet without touching the original snapshot workbook
  await writeXlsx(xlsxPath, [{ name: values["sheet-name"]!, columns: ALL_COLUMNS, rows }]);

  console.log(`Exported ${rows.length} rows:`);
  console.log(`  - ${csvPath}`);
  console.log(`  - ${xlsxPath}`);
  db.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
