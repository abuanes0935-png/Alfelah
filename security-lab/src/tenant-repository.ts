import type { SqlExecutor } from "./sessions.js";

const IDENTIFIER = /^[a-z][a-z0-9_]*$/;

export interface TenantSelectOptions {
  /** Static database table name; identifiers are validated before interpolation. */
  table: string;
  /** Explicit projection. Wildcards and SQL expressions are intentionally rejected. */
  columns: readonly string[];
  tenantId: string;
  /** Set for own-record access; adds an owner_user_id predicate. */
  ownerUserId?: string;
  limit?: number;
}

/**
 * The only supported read primitive for tenant-owned rows.
 * Tenant identity is always parameter-bound; callers cannot supply a WHERE clause.
 * Use ownerUserId for own-record permissions so ownership is enforced in SQL too.
 */
export async function selectTenantRows<Row = Record<string, unknown>>(
  db: SqlExecutor,
  options: TenantSelectOptions
): Promise<Row[]> {
  const { table, columns, tenantId, ownerUserId, limit = 100 } = options;
  if (!IDENTIFIER.test(table)) throw new Error("Invalid table identifier");
  if (columns.length === 0 || columns.some((column) => !IDENTIFIER.test(column))) {
    throw new Error("Invalid column projection");
  }
  if (!tenantId.trim()) throw new Error("Tenant ID is required");
  if (ownerUserId !== undefined && !ownerUserId.trim()) {
    throw new Error("Owner user ID cannot be empty");
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw new Error("Limit must be an integer between 1 and 500");
  }

  const values: unknown[] = [tenantId];
  let predicate = "tenant_id = $1";
  if (ownerUserId !== undefined) {
    values.push(ownerUserId);
    predicate += " AND owner_user_id = $2";
  }
  values.push(limit);

  const result = await db.query<Row>(
    `SELECT ${columns.join(", ")} FROM ${table} WHERE ${predicate} LIMIT $${values.length}`,
    values
  );
  return result.rows;
}
