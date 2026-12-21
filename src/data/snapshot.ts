import { resolve } from "node:path";
import ExcelJS from "exceljs";

export const DEFAULT_XLSX_PATH = resolve(
  process.env.KOPIS_SNAPSHOT_XLSX ?? resolve(import.meta.dir, "../../data/raw/snapshot.xlsx"),
);
export const DEFAULT_SNAPSHOT_SHEET = process.env.KOPIS_SNAPSHOT_SHEET ?? "";

export interface SnapshotRow {
  mt20Id: string;
  url: string;
  title: string;
  genre_hint: string;
  genre_norm: string;
  is_musical: string;
  공연기간: string;
  공연장소: string;
  공연시간: string;
  관람연령: string;
  티켓가격: string;
  출연진: string;
  창작자: string;
  제작진: string;
  "주최·주관": string;
  "기획·제작": string;
  최종수정: string;
  title_normalized: string;
  Criteria: string;
}

export const ORIGINAL_COLUMNS: (keyof SnapshotRow)[] = [
  "mt20Id",
  "url",
  "title",
  "genre_hint",
  "genre_norm",
  "is_musical",
  "공연기간",
  "공연장소",
  "공연시간",
  "관람연령",
  "티켓가격",
  "출연진",
  "창작자",
  "제작진",
  "주최·주관",
  "기획·제작",
  "최종수정",
  "title_normalized",
  "Criteria",
];

function cellToString(val: unknown): string {
  if (val == null) return "";
  if (typeof val === "object" && "text" in (val as Record<string, unknown>)) {
    return String((val as { text: unknown }).text ?? "").trim();
  }
  if (typeof val === "object" && "result" in (val as Record<string, unknown>)) {
    return String((val as { result: unknown }).result ?? "").trim();
  }
  return String(val).trim();
}

export function isEmptyOrNone(s: string | null | undefined): boolean {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t === "" || t === "해당정보 없음" || t === "없음";
}

export function rowNeedsOcr(
  row: Pick<SnapshotRow, "창작자" | "출연진" | "제작진" | "주최·주관" | "기획·제작">,
): boolean {
  return (
    isEmptyOrNone(row.창작자) ||
    isEmptyOrNone(row.출연진) ||
    isEmptyOrNone(row.제작진) ||
    isEmptyOrNone(row["주최·주관"]) ||
    isEmptyOrNone(row["기획·제작"])
  );
}

async function resolveSheetName(xlsxPath: string, requested: string): Promise<string> {
  if (requested) return requested;

  const reader = new ExcelJS.stream.xlsx.WorkbookReader(xlsxPath, {
    entries: "emit",
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "ignore",
    worksheets: "emit",
  });

  const candidates: { name: string; hasCriteria: boolean }[] = [];
  for await (const ws of reader) {
    const wsName = (ws as unknown as { name: string }).name;
    let headers: string[] = [];
    for await (const row of ws) {
      headers = (row.values as unknown[]).slice(1).map(cellToString);
      break;
    }
    if (headers.includes("mt20Id")) {
      candidates.push({ name: wsName, hasCriteria: headers.includes("Criteria") });
    }
  }

  if (candidates.length === 0) {
    throw new Error(`No sheet containing "mt20Id" header found in ${xlsxPath}`);
  }
  if (candidates.length === 1) return candidates[0]!.name;

  const withCriteria = candidates.filter((c) => c.hasCriteria);
  if (withCriteria.length === 1) return withCriteria[0]!.name;

  const names = candidates.map((c) => `"${c.name}"`).join(", ");
  throw new Error(
    `Ambiguous snapshot workbook ${xlsxPath}: multiple sheets contain "mt20Id" (${names}). Set KOPIS_SNAPSHOT_SHEET.`,
  );
}

export async function readSnapshot(
  xlsxPath: string = DEFAULT_XLSX_PATH,
  sheetName: string = DEFAULT_SNAPSHOT_SHEET,
): Promise<SnapshotRow[]> {
  const targetSheet = await resolveSheetName(xlsxPath, sheetName);

  const reader = new ExcelJS.stream.xlsx.WorkbookReader(xlsxPath, {
    entries: "emit",
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "ignore",
    worksheets: "emit",
  });

  const rows: SnapshotRow[] = [];
  let found = false;

  for await (const ws of reader) {
    const wsName = (ws as unknown as { name: string }).name;
    if (wsName !== targetSheet) {
      for await (const _ of ws) {
        // drain unmatched sheet
      }
      continue;
    }

    found = true;
    let headers: string[] = [];
    let rowNum = 0;

    for await (const row of ws) {
      rowNum += 1;
      const values = row.values as unknown[];
      if (rowNum === 1) {
        headers = values.slice(1).map(cellToString);
        continue;
      }

      const rec: Record<string, string> = {};
      for (let i = 0; i < headers.length; i++) {
        const key = headers[i];
        if (key) rec[key] = cellToString(values[i + 1]);
      }
      if (!rec.mt20Id) continue;
      rows.push({
        mt20Id: rec.mt20Id,
        url: rec.url ?? "",
        title: rec.title ?? "",
        genre_hint: rec.genre_hint ?? "",
        genre_norm: rec.genre_norm ?? "",
        is_musical: rec.is_musical ?? "",
        공연기간: rec["공연기간"] ?? "",
        공연장소: rec["공연장소"] ?? "",
        공연시간: rec["공연시간"] ?? "",
        관람연령: rec["관람연령"] ?? "",
        티켓가격: rec["티켓가격"] ?? "",
        출연진: rec["출연진"] ?? "",
        창작자: rec["창작자"] ?? "",
        제작진: rec["제작진"] ?? "",
        "주최·주관": rec["주최·주관"] ?? "",
        "기획·제작": rec["기획·제작"] ?? "",
        최종수정: rec["최종수정"] ?? "",
        title_normalized: rec.title_normalized ?? "",
        Criteria: rec.Criteria ?? "",
      });
    }
    break;
  }

  if (!found) {
    throw new Error(`Sheet "${targetSheet}" not found in ${xlsxPath}`);
  }
  return rows;
}
