import { parseArgs } from "node:util";
import { rebuildActorCredits } from "../src/actors/actor-store";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { db: { type: "string", default: DEFAULT_DB_PATH } },
});

const db = openStore(values.db);
rebuildActorCredits(db);
const counts = db.query("SELECT source, COUNT(DISTINCT name) AS names, COUNT(*) AS credits FROM actor_credits GROUP BY source").all();
db.close();
console.log(JSON.stringify(counts));
