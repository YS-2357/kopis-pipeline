import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadActorWorks } from "../src/actors/actor-store";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";
import { writeCsv, writeStyledTable } from "../src/data/table-file";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    "out-dir": { type: "string", default: resolve(import.meta.dir, "../data/work/export") },
    prefix: { type: "string", default: "Musical_Actors_in_Korea" },
    db: { type: "string", default: DEFAULT_DB_PATH },
  },
});

const COLUMNS = {
  ID: 8,
  Name_EN: 24,
  Name_KR: 20,
  "Year_First Production": 12,
  "Year_Latest Production": 12,
  "Number of Productions": 12,
  Productions_KR: 80,
};

const db = openStore(values.db);
const works = loadActorWorks(db);
const names = db.query("SELECT DISTINCT name FROM actor_credits WHERE source = 'kopis' ORDER BY name").all() as { name: string }[];
db.close();

const rows = names.map(({ name }, i) => {
  const list = works.get(name)!;
  const years = list.flatMap((w) => w.years.split(", ")).filter(Boolean).map(Number);
  return {
    ID: `A${String(i + 1).padStart(4, "0")}`,
    Name_EN: /[가-힣]/.test(name) ? "" : name,
    Name_KR: name,
    "Year_First Production": years.length > 0 ? Math.min(...years) : "",
    "Year_Latest Production": years.length > 0 ? Math.max(...years) : "",
    "Number of Productions": list.length,
    Productions_KR: list.map((w) => w.title).join(", "),
  };
});

const outDir = values["out-dir"]!;
mkdirSync(outDir, { recursive: true });
const base = join(outDir, values.prefix!);
const sheet = { name: "Musical Actors", columns: Object.keys(COLUMNS), rows };
await writeStyledTable(`${base}.xlsx`, sheet, Object.values(COLUMNS));
writeCsv(`${base}.csv`, sheet);
console.log(`Exported ${rows.length} actors to ${base}.xlsx and .csv`);
