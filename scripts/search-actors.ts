import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { ACTOR_SEARCH_RULES, parseActorSearchPayload } from "../src/actors/actor-search";
import { loadActorWorks, saveActorSearch, searchedNames } from "../src/actors/actor-store";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";

const USAGE = `Usage:
  search-actors.ts prepare --provider <account> --names <a,b,...> --file <batch.json>
  search-actors.ts import  --provider <account> --model <id> --batch <batch.json> --file <results.json>`;

interface Batch {
  rules: string;
  actors: { name: string; works: { id: string }[] }[];
}

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  options: {
    provider: { type: "string" },
    model: { type: "string" },
    names: { type: "string" },
    batch: { type: "string" },
    file: { type: "string" },
    db: { type: "string", default: DEFAULT_DB_PATH },
  },
});
const { provider, model, names, batch, file } = values;
const mode = positionals[0];

if (mode === "prepare" && provider && names && file) {
  const db = openStore(values.db);
  const works = loadActorWorks(db);
  const done = searchedNames(db, provider);
  db.close();
  const requested = Array.from(new Set(names.split(",").map((n) => n.trim()).filter(Boolean)));
  const missing = requested.filter((n) => !works.has(n));
  if (missing.length > 0) throw new Error(`Names not in actor_credits: ${missing.join(", ")}`);
  const actors = requested.filter((n) => !done.has(n)).map((name) => ({ name, works: works.get(name)! }));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ rules: ACTOR_SEARCH_RULES, actors } satisfies Batch, null, 1));
  console.log(`${file}: ${actors.length} names (${requested.length - actors.length} already searched)`);
} else if (mode === "import" && provider && model && batch && file) {
  const { actors } = JSON.parse(readFileSync(batch, "utf8")) as Batch;
  const { results } = JSON.parse(readFileSync(file, "utf8")) as { results: { name: string }[] };
  const byName = new Map(results.map((r) => [r.name, r]));
  const failed: string[] = [];
  const db = openStore(values.db);
  for (const { name, works } of actors) {
    try {
      const result = parseActorSearchPayload(byName.get(name), new Set(works.map((w) => w.id)));
      saveActorSearch(db, name, provider, model, result);
    } catch (err) {
      failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  db.close();
  console.log(`Imported ${actors.length - failed.length}/${actors.length} names for ${provider}`);
  if (failed.length > 0) throw new Error(`Rejected results:\n${failed.join("\n")}`);
} else {
  console.error(USAGE);
  process.exit(2);
}
