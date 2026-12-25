import { describe, expect, it, vi } from "vitest";
import { issueSession, resolveSession, revokeSession, type SqlExecutor } from "../src/sessions.js";

function fakeDb(rows: unknown[] = []): SqlExecutor & { query: ReturnType<typeof vi.fn> } {
  return { query: vi.fn(async (sql: string) => ({ rows: sql.includes("INSERT INTO user_sessions") ? [{ id: "session-1" }] : rows })) } as unknown as SqlExecutor & { query: ReturnType<typeof vi.fn> };
}

describe("persistent session lifecycle", () => {
  it("stores a digest rather than the bearer token", async () => {
    const db = fakeDb();
    const issued = await issueSession(db, "user-1");
    const [sql, values] = db.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("INSERT INTO user_sessions");
    expect(values[0]).toBe("user-1");
    expect(values[1]).not.toBe(issued.token);
    expect(String(values[1])).toMatch(/^[a-f0-9]{64}$/);
    expect(issued.token).toMatch(/^[A-Za-z0-9_-]{40,60}$/);
  });

  it("rejects invalid session lifetimes", async () => {
    const db = fakeDb();
    await expect(issueSession(db, "user-1", 1000)).rejects.toThrow("Session lifetime");
    expect(db.query).not.toHaveBeenCalled();
  });

  it("resolves an active session and updates last-seen", async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const db = fakeDb([{
      session_id: "session-1",
      user_id: "user-1",
      email_normalized: "user@example.test",
      display_name: "Test User",
      expires_at: expiresAt
    }]);
    const session = await resolveSession(db, "a".repeat(43));
    expect(session).toMatchObject({ sessionId: "session-1", userId: "user-1" });
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("rejects malformed tokens without querying the database", async () => {
    const db = fakeDb();
    expect(await resolveSession(db, "not-a-token")).toBeNull();
    expect(await revokeSession(db, "not-a-token")).toBe(false);
    expect(db.query).not.toHaveBeenCalled();
  });

  it("revokes an active session by digest", async () => {
    const db = fakeDb([{ id: "session-1" }]);
    expect(await revokeSession(db, "b".repeat(43))).toBe(true);
    const [sql, values] = db.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("revoked_at = now()");
    expect(values[0]).not.toBe("b".repeat(43));
  });
});
