import { resolve } from "node:path";
import { parseArgs } from "node:util";
import ExcelJS from "exceljs";
import { type ActorWork, loadActorPersons, loadActorWorks } from "../src/actors/actor-store";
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
const kopisNames = db.query("SELECT DISTINCT name FROM actor_credits WHERE source = 'kopis'").all() as { name: string }[];
db.close();

function addRow(name: string, actorWorks: ActorWork[]): void {
  const roles = actorWorks.map((w) => (w.roles ? `${w.title} (${w.roles})` : w.title)).join(" ; ");
  if (presentPersons.has(`${name}\n${roles}`)) return;
  const cells: Cells = plainStyles.map((style) => ({ value: null, style }));
  cells[nameColumn - 1]!.value = name;
  if (!/[가-힣]/.test(name)) cells[column.get("English Name")! - 1]!.value = name;
  cells[roleIndex] = {
    value: roles,
    style: { ...plainStyles[roleIndex], alignment: { vertical: "top", wrapText: false } },
  };
  rows.push({ name, cells });
}

const present = new Set(rows.map((r) => r.name));
// A workbook that already holds a person's row keeps that row only.
const roleIndex = column.get("배역(참고)")! - 1;
const presentPersons = new Set(rows.map((r) => `${r.name}\n${r.cells[roleIndex]!.value ?? ""}`));
for (const { name } of kopisNames) {
  const known = persons.get(name) ?? (present.has(name) ? [] : [works.get(name)!]);
  for (const actorWorks of known) addRow(name, actorWorks);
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
ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: column.size } };
const sourceColumn = column.get("표기 출처")!;
const validation = ws.getCell(2, sourceColumn).dataValidation;
if (validation) for (let r = 2; r <= last; r++) ws.getCell(r, sourceColumn).dataValidation = validation;

await wb.xlsx.writeFile(out);
console.log(`${out}: kept ${kept}, added ${rows.length - kept}, total ${rows.length}`);
