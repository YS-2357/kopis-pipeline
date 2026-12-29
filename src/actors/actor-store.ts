import type { Database } from "bun:sqlite";
import { SYNOPSIS_TARGET_WHERE_SQL } from "../data/synopsis-target";
import { isPlainKoreanName, parseKopisCast, parsePosterCast } from "./actor-names";

export interface ActorWork {
  id: string;
  title: string;
  years: string;
  roles: string;
}

/** KOPIS lists role names or the composer, not actors, in `출연진` for these performances. */
const NON_ACTOR_CASTS: ReadonlySet<string> = new Set(["PF131400", "PF138241", "PF265491"]);

/** Performances whose title or `출연진` lost characters in the snapshot. */
export function damagedPerformanceIds(db: Database): string[] {
  const rows = db
    .query(`SELECT mt20Id FROM performances WHERE instr(title || "출연진", char(65533)) > 0 AND ${SYNOPSIS_TARGET_WHERE_SQL}`)
    .all() as { mt20Id: string }[];
  return rows.map((r) => r.mt20Id);
}

/** Rebuilds the derived credit rows and applies `actor_corrections`. `actor_persons` stays untouched. */
export function rebuildActorCredits(db: Database): void {
  const rows = db
    .query(`SELECT mt20Id, "출연진" AS kopisCast, ocr_cast AS posterCast FROM performances WHERE ${SYNOPSIS_TARGET_WHERE_SQL}`)
    .all() as { mt20Id: string; kopisCast: string; posterCast: string }[];
  const kopisNames = rows.flatMap((r) => parseKopisCast(r.kopisCast));
  const knownNames = new Set(kopisNames.filter(isPlainKoreanName));
  // KOPIS writes some foreign names both with and without spaces; the spaced form wins.
  const spacedForm = new Map(kopisNames.filter((n) => n.includes(" ")).map((n) => [n.replaceAll(" ", ""), n]));
  const corrections = db.query("SELECT mt20Id, name, corrected_name FROM actor_corrections").all() as {
    mt20Id: string;
    name: string;
    corrected_name: string;
  }[];
  const correctedNames = new Map(corrections.map((c) => [`${c.mt20Id}/${c.name}`, c.corrected_name]));
  const insert = db.query("INSERT INTO actor_credits (name, mt20Id, source, role) VALUES (?, ?, ?, ?)");

  db.transaction(() => {
    db.run("DELETE FROM actor_credits");
    for (const r of rows) {
      const posterCredits = parsePosterCast(r.posterCast, knownNames);
      if (!NON_ACTOR_CASTS.has(r.mt20Id)) {
        const splitNames = new Set([...knownNames, ...posterCredits.map((c) => c.name)]);
        const names = parseKopisCast(r.kopisCast, splitNames).map((n) => correctedNames.get(`${r.mt20Id}/${n}`) ?? spacedForm.get(n) ?? n);
        for (const name of new Set(names)) insert.run(name, r.mt20Id, "kopis", "");
      }
      const roles = new Map<string, Set<string>>();
      for (const { name, role } of posterCredits) {
        const set = roles.get(name) ?? new Set();
        if (role) set.add(role);
        roles.set(name, set);
      }
      for (const [name, set] of roles) insert.run(name, r.mt20Id, "poster", Array.from(set).join(", "));
    }
    db.run(`
      UPDATE actor_credits SET role = x.role FROM actor_corrections x
      WHERE x.role != '' AND x.mt20Id = actor_credits.mt20Id AND x.corrected_name = actor_credits.name
    `);
  })();
}

interface CreditRow {
  name: string;
  person: string;
  role: string;
  id: string;
  title: string;
  year: string;
}

/** Groups tour stops and reruns of one title. The id is the first performance in the group. */
function groupWorks(rows: CreditRow[]): ActorWork[] {
  const works = new Map<string, { id: string; title: string; years: Set<string>; roles: Set<string> }>();
  for (const r of rows) {
    const title = r.title.replace(/\s*\[[^\]]*\]/g, "").trim();
    const work = works.get(title) ?? { id: r.id, title, years: new Set(), roles: new Set() };
    if (r.year) work.years.add(r.year);
    if (r.role) work.roles.add(r.role);
    works.set(title, work);
  }
  return Array.from(works.values(), (w) => ({
    id: w.id,
    title: w.title,
    years: Array.from(w.years).join(", "),
    roles: Array.from(w.roles).join(", "),
  }));
}

function creditRows(db: Database, person: string, join: string): CreditRow[] {
  return db
    .query(
      `SELECT c.name, ${person} AS person, c.role, p.mt20Id AS id, p.title, substr(p."공연기간", 1, 4) AS year
       FROM actor_credits c JOIN performances p USING (mt20Id) ${join}
       ORDER BY c.name, p."공연기간", p.mt20Id`,
    )
    .all() as CreditRow[];
}

export function loadActorWorks(db: Database): Map<string, ActorWork[]> {
  const byName = Map.groupBy(creditRows(db, "''", ""), (r) => r.name);
  return new Map(Array.from(byName, ([name, rows]) => [name, groupWorks(rows)]));
}

/** Works of each known person, for names that several people share. */
export function loadActorPersons(db: Database): Map<string, ActorWork[][]> {
  const byName = Map.groupBy(creditRows(db, "a.person", "JOIN actor_persons a USING (name, mt20Id)"), (r) => r.name);
  return new Map(
    Array.from(byName, ([name, rows]) => [name, Array.from(Map.groupBy(rows, (r) => r.person).values(), groupWorks)]),
  );
}

/** Works of shared names that no known person is linked to yet. */
export function loadUnassignedWorks(db: Database): Map<string, ActorWork[]> {
  const join = `LEFT JOIN actor_persons a USING (name, mt20Id)
       WHERE a.person IS NULL AND c.name IN (SELECT name FROM actor_persons)`;
  const byName = Map.groupBy(creditRows(db, "''", join), (r) => r.name);
  return new Map(Array.from(byName, ([name, rows]) => [name, groupWorks(rows)]));
}

function formatWork(work: ActorWork): string {
  return work.roles ? `${work.title} (${work.roles})` : work.title;
}

/** Appends the works that the reference text does not list yet. */
export function appendWorks(text: string, works: ActorWork[]): string {
  const parts = text.split(" ; ").filter(Boolean);
  return Array.from(new Set([...parts, ...works.map(formatWork)])).join(" ; ");
}

/** The only person who played a Korean role written as `Role (배역)` in the text, if there is exactly one. */
export function findPersonByRole(text: string, persons: ActorWork[][]): ActorWork[] | undefined {
  const roles = new Set(Array.from(text.matchAll(/\(([^)]*[가-힣][^)]*)\)/g), (m) => m[1]!.trim()));
  const matches = persons.filter((works) => works.some((w) => w.roles.split(/[,/]/).some((r) => roles.has(r.trim()))));
  return matches.length === 1 ? matches[0] : undefined;
}
