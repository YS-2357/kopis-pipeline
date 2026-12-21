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

export async function readSnapshot(
  xlsxPath: string = DEFAULT_XLSX_PATH,
  sheetName: string = DEFAULT_SNAPSHOT_SHEET,
): Promise<SnapshotRow[]> {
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
    if (sheetName && wsName !== sheetName) {
      for await (const _ of ws) {
        // drain unmatched sheet
      }
      continue;
    }

    let headers: string[] = [];
    let rowNum = 0;
    let matchedByHeader = Boolean(sheetName);

    for await (const row of ws) {
      rowNum += 1;
      const values = row.values as unknown[];
      if (rowNum === 1) {
        headers = values.slice(1).map(cellToString);
        if (!sheetName) {
          if (!headers.includes("mt20Id")) break;
          matchedByHeader = true;
        }
        continue;
      }
      if (!matchedByHeader) break;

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

    if (matchedByHeader) {
      found = true;
      break;
    }
  }

  if (!found) {
    const target = sheetName ? `Sheet "${sheetName}"` : 'A sheet containing "mt20Id" header';
    throw new Error(`${target} not found in ${xlsxPath}`);
  }
  return rows;
}
