import { parseArgs } from "node:util";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    old: { type: "string" },
    new: { type: "string" },
    key: { type: "string", default: "mt20Id" },
  },
});

if (!values.old || !values.new) {
  console.error("Usage: bun run scripts/verify-diff.ts --old <old.csv> --new <new.csv> [--key mt20Id]");
  process.exit(1);
}

function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const clean = text.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((c) => c.length > 0)) records.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.length > 0)) records.push(row);
  }

  const headers = records[0] ?? [];
  const rows = records.slice(1).map((cols) => {
    const rec: Record<string, string> = {};
    for (let i = 0; i < headers.length; i++) rec[headers[i]!] = cols[i] ?? "";
    return rec;
  });
  return { headers, rows };
}

const keyCol = values.key!;
const oldCsv = parseCsv(await Bun.file(values.old).text());
const newCsv = parseCsv(await Bun.file(values.new).text());

const oldMap = new Map(oldCsv.rows.map((r) => [r[keyCol] ?? "", r]));
const newMap = new Map(newCsv.rows.map((r) => [r[keyCol] ?? "", r]));

const added: string[] = [];
const removed: string[] = [];
const fieldChangeCounts: Record<string, number> = {};
let changedRows = 0;

for (const id of newMap.keys()) {
  if (!oldMap.has(id)) added.push(id);
}
for (const id of oldMap.keys()) {
  if (!newMap.has(id)) removed.push(id);
}

const commonHeaders = oldCsv.headers.filter((h) => newCsv.headers.includes(h) && h !== keyCol);
for (const [id, oldRow] of oldMap.entries()) {
  const newRow = newMap.get(id);
  if (!newRow) continue;
  let rowChanged = false;
  for (const h of commonHeaders) {
    if ((oldRow[h] ?? "").trim() !== (newRow[h] ?? "").trim()) {
      fieldChangeCounts[h] = (fieldChangeCounts[h] ?? 0) + 1;
      rowChanged = true;
    }
  }
  if (rowChanged) changedRows += 1;
}

console.log(
  JSON.stringify(
    {
      oldRows: oldMap.size,
      newRows: newMap.size,
      addedCount: added.length,
      removedCount: removed.length,
      changedRows,
      addedColumns: newCsv.headers.filter((h) => !oldCsv.headers.includes(h)),
      fieldChangeCounts,
      addedSamples: added.slice(0, 10),
      removedSamples: removed.slice(0, 10),
    },
    null,
    2,
  ),
);
