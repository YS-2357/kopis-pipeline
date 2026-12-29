import { parseArgs } from "node:util";
import { damagedPerformanceIds, rebuildActorCredits } from "../src/actors/actor-store";
import { DEFAULT_DB_PATH, openStore } from "../src/data/store";
import { KopisClient } from "../src/kopis/client";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { db: { type: "string", default: DEFAULT_DB_PATH } },
});

const db = openStore(values.db);
const damaged = damagedPerformanceIds(db);
if (damaged.length > 0) {
  const client = new KopisClient();
  for (const id of damaged) {
    const detail = await client.getDetail(id);
    if (!detail?.prfnm || `${detail.prfnm}${detail.prfcast}`.includes("\uFFFD")) throw new Error(`KOPIS has no intact record for ${id}`);
    // An empty KOPIS cast must not erase the snapshot's names.
    db.query(`UPDATE performances SET title = ?1, "출연진" = CASE WHEN ?2 = '' THEN "출연진" ELSE ?2 END WHERE mt20Id = ?3`)
      .run(detail.prfnm, detail.prfcast.trim(), id);
  }
  console.log(`Repaired ${damaged.length} damaged performances from KOPIS`);
}
rebuildActorCredits(db);
const counts = db.query("SELECT source, COUNT(DISTINCT name) AS names, COUNT(*) AS credits FROM actor_credits GROUP BY source").all();
db.close();
console.log(JSON.stringify(counts));
