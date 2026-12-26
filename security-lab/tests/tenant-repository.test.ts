import { describe, expect, it, vi } from "vitest";
import { selectTenantRows } from "../src/tenant-repository.js";
import type { SqlExecutor } from "../src/sessions.js";

function fakeDb(rows: unknown[] = []) {
  const query = vi.fn(async () => ({ rows }));
  return { db: { query } as unknown as SqlExecutor, query };
}

describe("tenant-scoped repository", () => {
  it("always binds tenant ID in the SQL predicate", async () => {
    const { db, query } = fakeDb([{ id: "r1" }]);
    const rows = await selectTenantRows(db, {
      table: "business_records",
      columns: ["id", "created_at"],
      tenantId: "tenant-a"
    });
    expect(rows).toEqual([{ id: "r1" }]);
    expect(query).toHaveBeenCalledWith(
      "SELECT id, created_at FROM business_records WHERE tenant_id = $1 LIMIT $2",
      ["tenant-a", 100]
    );
  });

  it("adds authenticated owner ID for own-record queries", async () => {
    const { db, query } = fakeDb();
    await selectTenantRows(db, {
      table: "business_records",
      columns: ["id"],
      tenantId: "tenant-a",
      ownerUserId: "user-a",
      limit: 25
    });
    expect(query).toHaveBeenCalledWith(
      "SELECT id FROM business_records WHERE tenant_id = $1 AND owner_user_id = $2 LIMIT $3",
      ["tenant-a", "user-a", 25]
    );
  });

  it("rejects unsafe identifiers and SQL expressions", async () => {
    const { db, query } = fakeDb();
    await expect(selectTenantRows(db, {
      table: "business_records; DROP TABLE users",
      columns: ["id"],
      tenantId: "tenant-a"
    })).rejects.toThrow("Invalid table identifier");
    await expect(selectTenantRows(db, {
      table: "business_records",
      columns: ["id, email"],
      tenantId: "tenant-a"
    })).rejects.toThrow("Invalid column projection");
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects empty scope and invalid limits", async () => {
    const { db } = fakeDb();
    await expect(selectTenantRows(db, {
      table: "business_records", columns: ["id"], tenantId: " "
    })).rejects.toThrow("Tenant ID is required");
    await expect(selectTenantRows(db, {
      table: "business_records", columns: ["id"], tenantId: "tenant-a", limit: 501
    })).rejects.toThrow("Limit must be an integer between 1 and 500");
  });
});
