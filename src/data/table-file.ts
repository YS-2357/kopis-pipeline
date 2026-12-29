import { writeFileSync } from "node:fs";
import ExcelJS from "exceljs";

export interface TableSheet {
  name: string;
  columns: readonly string[];
  rows: Record<string, unknown>[];
}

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

/** Writes UTF-8 with BOM for clean Korean rendering in Excel/Numbers. */
export function writeCsv(path: string, { columns, rows }: Pick<TableSheet, "columns" | "rows">): void {
  const lines = [columns.map(csvEscape).join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvEscape(r[c])).join(","));
  writeFileSync(path, `\uFEFF${lines.join("\n")}\n`, "utf8");
}

/** Writes one sheet as a formatted Excel table: font, column widths, frozen first column and row stripes. */
export async function writeStyledTable(path: string, sheet: TableSheet, widths: readonly number[]): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet.name, { views: [{ state: "frozen", xSplit: 1, ySplit: 1 }] });
  ws.addTable({
    name: "Table1",
    ref: "A1",
    headerRow: true,
    style: { theme: "TableStyleMedium4", showRowStripes: true },
    columns: sheet.columns.map((name) => ({ name, filterButton: true })),
    rows: sheet.rows.map((r) => sheet.columns.map((c) => excelCell(r[c]))),
  });
  ws.columns.forEach((column, i) => {
    column.width = widths[i];
  });
  ws.eachRow((row) =>
    row.eachCell((cell) => {
      cell.font = { name: "함초롬돋움", size: 10 };
      cell.alignment = { vertical: "middle" };
    }),
  );
  await wb.xlsx.writeFile(path);
}

export async function writeXlsx(path: string, sheets: TableSheet[]): Promise<void> {
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: path });
  for (const { name, columns, rows } of sheets) {
    const ws = wb.addWorksheet(name);
    ws.addRow([...columns]).commit();
    for (const r of rows) ws.addRow(columns.map((c) => excelCell(r[c]))).commit();
    ws.commit();
  }
  await wb.commit();
}
