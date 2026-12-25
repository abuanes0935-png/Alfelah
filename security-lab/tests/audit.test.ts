import { describe, expect, it, vi } from "vitest";
import { appendAuditEvent } from "../src/audit.js";
import type { SqlExecutor } from "../src/sessions.js";

function fakeDb() {
  const query = vi.fn(async () => ({ rows: [] }));
  return { db: { query } as unknown as SqlExecutor, query };
}

describe("structured audit events", () => {
  it("writes actor, tenant, target and JSON details using bound parameters", async () => {
    const { db, query } = fakeDb();
    await appendAuditEvent(db, {
      actor: { userId: "user-1", tenantId: "tenant-1" },
      eventType: "records.created",
      targetType: "record",
      targetId: "record-1",
      details: { source: "api", changedFields: ["title"] }
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO audit_events"),
      [
        "tenant-1", "user-1", "records.created", "record", "record-1",
        JSON.stringify({ source: "api", changedFields: ["title"] })
      ]
    );
  });

  it("supports user-level events without a tenant", async () => {
    const { db, query } = fakeDb();
    await appendAuditEvent(db, {
      actor: { userId: "user-1" },
      eventType: "auth.login"
    });
    expect(query.mock.calls[0]?.[1]).toEqual([
      null, "user-1", "auth.login", null, null, "{}"
    ]);
  });

  it("rejects invalid event types and missing actor context", async () => {
    const { db, query } = fakeDb();
    await expect(appendAuditEvent(db, {
      actor: { userId: "user-1" }, eventType: "Bad Event"
    })).rejects.toThrow("Invalid audit event type");
    await expect(appendAuditEvent(db, {
      actor: { userId: " " }, eventType: "records.updated"
    })).rejects.toThrow("Audit actor is required");
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects empty tenant scope", async () => {
    const { db, query } = fakeDb();
    await expect(appendAuditEvent(db, {
      actor: { userId: "user-1", tenantId: " " },
      eventType: "records.updated"
    })).rejects.toThrow("Audit tenant cannot be empty");
    expect(query).not.toHaveBeenCalled();
  });
});
