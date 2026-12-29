import { resolve } from "node:path";
import { parseArgs } from "node:util";
import ExcelJS from "exceljs";
import { type ActorWork, appendWorks, findPersonByRole, loadActorPersons, loadActorWorks, loadUnassignedWorks } from "../src/actors/actor-store";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    template: { type: "string" },
    out: { type: "string" },
    notes: { type: "string" },
    db: { type: "string", default: DEFAULT_DB_PATH },
  },
});
const { template, out, notes } = values;
if (!template || !out || resolve(template) === resolve(out)) {
  console.error("Usage: export-actors.ts --template <names.xlsx> --out <result.xlsx> [--notes <notes.json>] (template and out must differ)");
  process.exit(2);
}

const NAME = "한글 이름";
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(template);
const ws = wb.getWorksheet("Actors");
if (!ws) throw new Error(`${template}: sheet "Actors" not found`);
const column = new Map<string, number>();
ws.getRow(1).eachCell((cell, i) => column.set(cell.text.trim(), i));
for (const header of [NAME, "English Name", "표기 출처", "배역(참고)", "Notes"]) {
  if (!column.has(header)) throw new Error(`${template}: column "${header}" not found`);
}
const nameColumn = column.get(NAME)!;

type Cells = { value: ExcelJS.CellValue; style: Partial<ExcelJS.Style> }[];
const plainStyles = Array.from({ length: column.size }, (_, i): Partial<ExcelJS.Style> => {
  const { fill: _fill, ...style } = ws.getCell(2, i + 1).style;
  return style;
});
const rows: { name: string; cells: Cells }[] = [];
for (let r = 2; r <= ws.rowCount; r++) {
  const name = ws.getCell(r, nameColumn).text.trim();
  if (!name) continue;
  const cells = plainStyles.map((_, i) => ({ value: ws.getCell(r, i + 1).value, style: ws.getCell(r, i + 1).style }));
  rows.push({ name, cells });
}
const kept = rows.length;

const db = openStore(values.db);
const works = loadActorWorks(db);
const persons = loadActorPersons(db);
const unassigned = loadUnassignedWorks(db);
const kopisNames = db.query("SELECT DISTINCT name FROM actor_credits WHERE source = 'kopis'").all() as { name: string }[];
db.close();

const roleIndex = column.get("배역(참고)")! - 1;
const roleStyle = { ...plainStyles[roleIndex], alignment: { vertical: "top", wrapText: false } } as Partial<ExcelJS.Style>;
const roleText = (cells: Cells) => String(cells[roleIndex]!.value ?? "");

function addRow(name: string, actorWorks: ActorWork[], note: string | null = null): void {
  const cells: Cells = plainStyles.map((style) => ({ value: null, style }));
  cells[nameColumn - 1]!.value = name;
  if (!/[가-힣]/.test(name)) cells[column.get("English Name")! - 1]!.value = name;
  cells[roleIndex] = { value: appendWorks("", actorWorks), style: roleStyle };
  cells[column.get("Notes")! - 1]!.value = note;
  rows.push({ name, cells });
}

const templateRows = Map.groupBy(rows, (r) => r.name);
let extended = 0;
for (const { name } of kopisNames) {
  const own = templateRows.get(name) ?? [];
  const split = persons.get(name);
  for (const actorWorks of split ?? [works.get(name)!]) {
    // A workbook that already holds a person's works keeps that row as it is.
    if (own.some(({ cells }) => appendWorks(roleText(cells), actorWorks) === roleText(cells))) continue;
    // A shared name takes works only when a role shows which person the row is.
    const row = split ? own.find(({ cells }) => findPersonByRole(roleText(cells), split) === actorWorks) : own[0];
    if (!row) {
      addRow(name, actorWorks);
      continue;
    }
    row.cells[roleIndex] = { value: appendWorks(roleText(row.cells), actorWorks), style: { ...row.cells[roleIndex]!.style, alignment: roleStyle.alignment } };
    extended++;
  }
  const rest = unassigned.get(name);
  if (rest && !own.some(({ cells }) => appendWorks(roleText(cells), rest) === roleText(cells))) {
    addRow(name, rest, "동명이인 중 누구의 출연작인지 확인 필요");
  }
}
if (notes) {
  // { "<name>": "<note>" }; a note never replaces text that is already in the workbook.
  const noteByName = JSON.parse(await Bun.file(notes).text()) as Record<string, string>;
  const unknown = Object.keys(noteByName).filter((n) => !rows.some((r) => r.name === n));
  if (unknown.length > 0) throw new Error(`${notes}: names not in the workbook: ${unknown.join(", ")}`);
  for (const { name, cells } of rows) {
    const cell = cells[column.get("Notes")! - 1]!;
    if (noteByName[name] && !cell.value) cell.value = noteByName[name];
  }
}
rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

rows.forEach(({ cells }, r) => {
  // Heights belong to the row's old position, so let Excel fit each row again.
  (ws.getRow(r + 2) as { height?: number }).height = undefined;
  cells.forEach(({ value, style }, i) => {
    const cell = ws.getCell(r + 2, i + 1);
    cell.value = value;
    cell.style = style;
  });
});
const last = rows.length + 1;
// Rows without a name are dropped, so the old tail must not stay behind.
if (ws.rowCount > last) ws.spliceRows(last + 1, ws.rowCount - last);
ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: column.size } };
const sourceColumn = column.get("표기 출처")!;
const validation = ws.getCell(2, sourceColumn).dataValidation;
if (validation) for (let r = 2; r <= last; r++) ws.getCell(r, sourceColumn).dataValidation = validation;

await wb.xlsx.writeFile(out);
console.log(`${out}: kept ${kept} (${extended} extended), added ${rows.length - kept}, total ${rows.length}`);
