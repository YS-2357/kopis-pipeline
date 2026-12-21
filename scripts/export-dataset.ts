import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import ExcelJS from "exceljs";
import { ORIGINAL_COLUMNS } from "../src/data/sheet7";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    "only-processed": { type: "boolean", default: false },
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
] as const;

const ALL_COLUMNS = [...ORIGINAL_COLUMNS, ...ADDED_COLUMNS];
const EXCEL_MAX_CELL = 32767;

function csvEscape(val: unknown): string {
  const s = val == null ? "" : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function excelCell(val: unknown): string | number {
  if (typeof val === "number") return val;
  const s = val == null ? "" : String(val);
  return s.length > EXCEL_MAX_CELL ? `${s.slice(0, EXCEL_MAX_CELL - 12)} [TRUNCATED]` : s;
}

async function main() {
  const db = openStore(values.db);
  const where = values["only-processed"] ? "WHERE api_synced_at IS NOT NULL" : "";
  const rows = db
    .query(`SELECT * FROM performances ${where} ORDER BY rowid`)
    .all() as Record<string, unknown>[];

  mkdirSync(values["out-dir"]!, { recursive: true });
  const csvPath = join(values["out-dir"]!, `${values.prefix}.csv`);
  const xlsxPath = join(values["out-dir"]!, `${values.prefix}.xlsx`);

  // Write UTF-8 with BOM CSV for clean Korean rendering in Excel/Numbers
  const csvLines = [ALL_COLUMNS.map(csvEscape).join(",")];
  for (const r of rows) {
    csvLines.push(ALL_COLUMNS.map((c) => csvEscape(r[c])).join(","));
  }
  writeFileSync(csvPath, `\uFEFF${csvLines.join("\n")}\n`, "utf8");

  // Write XLSX via streaming writer
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: xlsxPath });
  const ws = wb.addWorksheet("kopis_musical_enriched");
  ws.addRow(ALL_COLUMNS).commit();
  for (const r of rows) {
    ws.addRow(ALL_COLUMNS.map((c) => excelCell(r[c]))).commit();
  }
  await wb.commit();

  console.log(`Exported ${rows.length} rows:`);
  console.log(`  - ${csvPath}`);
  console.log(`  - ${xlsxPath}`);
  db.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
