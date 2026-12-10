import { sql, type Column } from "drizzle-orm";

/** Match literal text, including underscores in application IDs and permission codes. */
export function containsText(keyword: string, ...columns: Column[]) {
  return sql`(${sql.join(columns.map(column =>
    sql`strpos(lower(${column}), lower(${keyword}::text)) > 0`), sql` or `)} )`;
}
