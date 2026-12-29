import type { Database } from "bun:sqlite";
import { SYNOPSIS_TARGET_WHERE_SQL } from "../data/synopsis-target";
import { isPlainKoreanName, parseKopisCast, parsePosterCast } from "./actor-names";
import type { ActorSearchResult, ActorWork } from "./actor-search";

export type CreditSource = "kopis" | "poster";

/** Rebuilds the derived credit rows. Search results stay untouched. */
export function rebuildActorCredits(db: Database): void {
  const rows = db
    .query(`SELECT mt20Id, "출연진" AS kopisCast, ocr_cast AS posterCast FROM performances WHERE ${SYNOPSIS_TARGET_WHERE_SQL}`)
    .all() as { mt20Id: string; kopisCast: string; posterCast: string }[];
  const knownNames = new Set(rows.flatMap((r) => parseKopisCast(r.kopisCast)).filter(isPlainKoreanName));
  const insert = db.query("INSERT INTO actor_credits (name, mt20Id, source, role) VALUES (?, ?, ?, ?)");

  db.transaction(() => {
    db.run("DELETE FROM actor_credits");
    for (const r of rows) {
      for (const name of parseKopisCast(r.kopisCast, knownNames)) insert.run(name, r.mt20Id, "kopis", "");
      const roles = new Map<string, Set<string>>();
      for (const { name, role } of parsePosterCast(r.posterCast, knownNames)) {
        const set = roles.get(name) ?? new Set();
        if (role) set.add(role);
        roles.set(name, set);
      }
      for (const [name, set] of roles) insert.run(name, r.mt20Id, "poster", Array.from(set).join(", "));
    }
  })();
}

/** Groups tour stops and reruns of one title. The id is the first performance in the group. */
export function loadActorWorks(db: Database): Map<string, ActorWork[]> {
  const rows = db
    .query(
      `SELECT c.name, c.role, p.mt20Id AS id, p.title, substr(p."공연기간", 1, 4) AS year
       FROM actor_credits c JOIN performances p USING (mt20Id)
       ORDER BY c.name, p."공연기간", p.mt20Id`,
    )
    .all() as { name: string; role: string; id: string; title: string; year: string }[];
  const byName = new Map<string, Map<string, { id: string; title: string; years: Set<string>; roles: Set<string> }>>();
  for (const r of rows) {
    const title = r.title.replace(/\s*\[[^\]]*\]/g, "").trim();
    const works = byName.get(r.name) ?? new Map();
    const work = works.get(title) ?? { id: r.id, title, years: new Set(), roles: new Set() };
    if (r.year) work.years.add(r.year);
    if (r.role) work.roles.add(r.role);
    works.set(title, work);
    byName.set(r.name, works);
  }
  return new Map(
    Array.from(byName, ([name, works]) => [
      name,
      Array.from(works.values(), (w) => ({
        id: w.id,
        title: w.title,
        years: Array.from(w.years).join(", "),
        roles: Array.from(w.roles).join(", "),
      })),
    ]),
  );
}

export function searchedNames(db: Database, provider: string): Set<string> {
  const rows = db.query("SELECT name FROM actor_searches WHERE provider = ?").all(provider) as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

export function saveActorSearch(
  db: Database,
  name: string,
  provider: string,
  model: string,
  result: ActorSearchResult,
): void {
  db.query(
    `INSERT OR REPLACE INTO actor_searches (name, provider, model, verdict, persons_json, searched_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(name, provider, model, result.verdict, JSON.stringify(result.persons), new Date().toISOString());
}
