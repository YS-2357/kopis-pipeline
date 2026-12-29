import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { hasNameIssue } from "../src/actors/actor-names";
import { loadActorWorks } from "../src/actors/actor-store";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";
import { writeCsv, writeXlsx } from "../src/data/table-file";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    "out-dir": { type: "string", default: resolve(import.meta.dir, "../data/work/export") },
    prefix: { type: "string", default: "kopis_actors" },
    db: { type: "string", default: DEFAULT_DB_PATH },
  },
});

const COLUMNS = ["이름", "영어 이름", "동명이인", "공연 수", "작품 수", "활동 연도", "작품", "배역", "이름 확인"];

const db = openStore(values.db);
const works = loadActorWorks(db);
const names = db
  .query("SELECT name, MAX(source = 'kopis') AS inKopis, COUNT(DISTINCT mt20Id) AS performances FROM actor_credits GROUP BY name ORDER BY name")
  .all() as { name: string; inKopis: number; performances: number }[];
db.close();

const rowsFor = (inKopis: number) =>
  names
    .filter((n) => n.inKopis === inKopis)
    .map(({ name, performances }) => {
      const list = works.get(name)!;
      const years = list.flatMap((w) => w.years.split(", ")).filter(Boolean).sort();
      return {
        이름: name,
        "영어 이름": "",
        동명이인: "미확인",
        "공연 수": performances,
        "작품 수": list.length,
        "활동 연도": years.length > 0 ? `${years[0]}~${years.at(-1)}` : "",
        작품: list.map((w) => `${w.title} (${w.years})`).join(", "),
        배역: Array.from(new Set(list.map((w) => w.roles).filter(Boolean))).join(", "),
        "이름 확인": hasNameIssue(name) ? "글자 깨짐" : "",
      };
    });

const sheets = [
  { name: "배우 명단", columns: COLUMNS, rows: rowsFor(1) },
  { name: "포스터만 (확인 필요)", columns: COLUMNS, rows: rowsFor(0) },
];
const outDir = values["out-dir"]!;
mkdirSync(outDir, { recursive: true });
await writeXlsx(join(outDir, `${values.prefix}.xlsx`), sheets);
writeCsv(join(outDir, `${values.prefix}.csv`), sheets[0]!);
writeCsv(join(outDir, `${values.prefix}_poster_only.csv`), sheets[1]!);
console.log(`Exported ${sheets.map((s) => `${s.name}=${s.rows.length}`).join(", ")} to ${outDir}`);
