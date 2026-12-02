export interface ActiveRepoFilterOptions {
  includeArchived?: boolean;
  includeDeleted?: boolean;
  includePaused?: boolean;
}

export function activeRepoConditions(
  options: ActiveRepoFilterOptions = {},
  alias = 'r'
): string[] {
  const conditions: string[] = [];
  const t = alias ? `${alias}.` : '';
  if (!options.includeDeleted)  conditions.push(`(${t}is_deleted = false OR ${t}is_deleted IS NULL)`);
  if (!options.includeArchived) conditions.push(`(${t}is_archived = false OR ${t}is_archived IS NULL)`);
  if (!options.includePaused)   conditions.push(`(${t}priority != 'paused' OR ${t}priority IS NULL)`);
  return conditions;
}

/**
 * `AND column IN ($n, ...)` for an optional list of values, numbering its
 * placeholders from `firstIndex`. No list: no condition. Empty list: matches nothing.
 */
export function inListCondition(
  column: string,
  values: string[] | undefined,
  firstIndex: number,
): { sql: string; params: string[] } {
  if (!values) return { sql: '', params: [] };
  if (values.length === 0) return { sql: ' AND 1 = 0', params: [] };
  const placeholders = values.map((_, i) => `$${firstIndex + i}`).join(', ');
  return { sql: ` AND ${column} IN (${placeholders})`, params: values };
}
