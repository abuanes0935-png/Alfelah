import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { buildApp } from "../src/app.js";
import { requirePermission } from "../src/auth.js";
import { hashPassword } from "../src/crypto.js";
import type { SqlExecutor } from "../src/sessions.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const token = "a".repeat(43);

function makeDb(passwordHash: string, options: { validSession?: boolean; membership?: boolean } = {}) {
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    if (sql.includes("FROM users WHERE email_normalized")) {
      return { rows: [{ id: userId, email_normalized: "owner@example.test", display_name: "Owner", password_hash: passwordHash }] };
    }
    if (sql.includes("FROM tenant_memberships m") && sql.includes("JOIN tenants t")) {
      if (options.membership === false) return { rows: [] };
      if (sql.includes("AND m.tenant_id = $2") && values?.[1] !== tenantId) return { rows: [] };
      return { rows: [{ user_id: userId, tenant_id: tenantId, role: "owner", status: "active", tenant_name: "Test Center", userId, tenantId, tenantName: "Test Center" }] };
    }
    if (sql.includes("FROM user_sessions s")) {
      if (options.validSession === false) return { rows: [] };
      return { rows: [{ session_id: "session-1", user_id: userId, email_normalized: "owner@example.test", display_name: "Owner", expires_at: new Date(Date.now() + 60_000) }] };
    }
    if (sql.includes("INSERT INTO user_sessions")) return { rows: [{ id: "session-1" }] };
    if (sql.includes("RETURNING id") && sql.includes("UPDATE user_sessions")) return { rows: [{ id: "session-1" }] };
    return { rows: [] };
  });
  return { query } as unknown as SqlExecutor & { query: typeof query };
}

describe("authenticated API routes", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof makeDb>;
  const password = "Correct horse battery staple 42!";

  beforeAll(async () => {
    db = makeDb(await hashPassword(password));
    app = await buildApp(db);
    app.get("/protected-test", { preHandler: requirePermission(db, "records:read") }, async (request) => ({ ok: true, tenantId: request.authContext?.membership.tenantId ?? null, actorId: request.authContext?.session.userId ?? null }));
    await app.ready();
  });

  afterAll(async () => { await app.close(); });

  it("logs in, returns a one-time bearer token and active memberships", async () => {
    const response = await app.inject({
      method: "POST", url: "/auth/login",
      payload: { email: "OWNER@example.test", password }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      tokenType: "Bearer",
      user: { id: userId, email: "owner@example.test" },
      memberships: [{ tenantId, role: "owner" }]
    });
    expect(response.json().accessToken).toMatch(/^[A-Za-z0-9_-]{40,60}$/);
    expect(response.headers["cache-control"]).toContain("no-store");
  });

  it("uses a generic error for invalid credentials", async () => {
    const response = await app.inject({
      method: "POST", url: "/auth/login",
      payload: { email: "owner@example.test", password: "wrong password" }
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "Invalid email or password" });
  });

  it("rejects malformed login payloads", async () => {
    const response = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "bad", password: "" } });
    expect(response.statusCode).toBe(400);
  });

  it("requires authentication and a tenant-scoped permission", async () => {
    const missing = await app.inject({ method: "GET", url: "/protected-test" });
    expect(missing.statusCode).toBe(401);
    const allowed = await app.inject({
      method: "GET", url: "/protected-test",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId }
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toEqual({ ok: true, tenantId, actorId: userId });
  });

  it("reports ready when the database query succeeds", async () => {
    const response = await app.inject({ method: "GET", url: "/ready" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ready" });
  });

  it("revokes the current bearer session on logout", async () => {
    const response = await app.inject({
      method: "POST", url: "/auth/logout",
      headers: { authorization: `Bearer ${token}` }
    });
    expect(response.statusCode).toBe(204);
  });

  it("returns the authenticated user's memberships", async () => {
    const response = await app.inject({
      method: "GET", url: "/auth/me",
      headers: { authorization: `Bearer ${token}` }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().memberships[0]).toMatchObject({ tenantId, role: "owner" });
  });

  it("rejects cross-tenant membership context", async () => {
    const response = await app.inject({
      method: "GET", url: "/auth/tenant-context",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": "33333333-3333-4333-8333-333333333333" }
    });
    expect(response.statusCode).toBe(403);
  });
  
  it("clears tenant context when authentication is denied", async () => {
    const deniedDb = makeDb(await hashPassword(password), { validSession: false });
    const request = { headers: {} } as unknown as FastifyRequest;
    request.authContext = {
      session: {
        sessionId: "stale-session",
        userId,
        email: "owner@example.test",
        displayName: "Owner",
        expiresAt: new Date(Date.now() + 60_000)
      },
      membership: { userId, tenantId, role: "owner", status: "active" }
    };
    const reply = {
      code: vi.fn().mockReturnThis(),
      send: vi.fn().mockReturnThis()
    } as unknown as FastifyReply;

    await requirePermission(deniedDb, "records:read")(request, reply);

    expect(reply.code).toHaveBeenCalledWith(401);
    expect(request.authContext).toBeNull();
  });
});
