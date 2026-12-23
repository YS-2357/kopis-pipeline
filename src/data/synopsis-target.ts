export const SYNOPSIS_TARGET_CRITERIA = [
  "included_original",
  "included_origianl",
  "excluded_original_duplicate",
  "excluded_licensed",
  "",
] as const;

export const SYNOPSIS_TARGET_WHERE_SQL = `(${[
  `Criteria IN (${SYNOPSIS_TARGET_CRITERIA.map((c) => `'${c}'`).join(", ")})`,
  `row_source = 'incremental'`,
].join(" OR ")})`;

const TARGET_SET = new Set<string>(SYNOPSIS_TARGET_CRITERIA);

export function isSynopsisTargetRow(row: { Criteria?: string | null; row_source?: string | null }): boolean {
  if (row.row_source === "incremental") return true;
  return TARGET_SET.has((row.Criteria ?? "").trim());
}
