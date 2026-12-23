import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import ExcelJS from "exceljs";
import { DEFAULT_XLSX_PATH, ORIGINAL_COLUMNS } from "../src/data/snapshot";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";
import { SYNOPSIS_TARGET_WHERE_SQL } from "../src/data/synopsis-target";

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

  // Write UTF-8 with BOM CSV for clean Korean rendering in Excel/Numbers
  const csvLines = [ALL_COLUMNS.map(csvEscape).join(",")];
  for (const r of rows) {
    csvLines.push(ALL_COLUMNS.map((c) => csvEscape(r[c])).join(","));
  }
  writeFileSync(csvPath, `\uFEFF${csvLines.join("\n")}\n`, "utf8");

  // Write a fresh standalone workbook/sheet without touching the original snapshot workbook
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: xlsxPath });
  const ws = wb.addWorksheet(values["sheet-name"]!);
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
