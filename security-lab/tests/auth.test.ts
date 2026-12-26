import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { requirePermission, type NeonTokenVerifier } from "../src/auth.js";
import type { SqlExecutor } from "../src/sessions.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const token = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiIyMjIyMjIyMiJ9.signature";

function makeDb(options: { membership?: boolean } = {}) {
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    if (sql.includes("INSERT INTO public.users")) {
      return { rows: [{ id: userId, email_normalized: "owner@example.test", display_name: "Owner" }] };
    }
    if (sql.includes("FROM public.tenant_memberships m") && sql.includes("JOIN public.tenants t")) {
      if (options.membership === false) return { rows: [] };
      if (sql.includes("AND m.tenant_id = $2") && values?.[1] !== tenantId) return { rows: [] };
      if (sql.includes('AS "userId"')) {
        return { rows: [{ userId, tenantId, role: "owner", status: "active" }] };
      }
      return { rows: [{ user_id: userId, tenant_id: tenantId, role: "owner", status: "active", tenant_name: "Al-Felah Digital Studio" }] };
    }
    return { rows: [] };
  });
  return { query } as unknown as SqlExecutor & { query: typeof query };
}

const verifyToken: NeonTokenVerifier = async (candidate) => candidate === token
  ? { sub: userId, exp: Math.floor(Date.now() / 1000) + 600, iss: "https://auth.example.test", aud: "https://auth.example.test" }
  : null;

describe("Neon Managed Auth API routes", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof makeDb>;

  beforeAll(async () => {
    db = makeDb();
    app = await buildApp(db, verifyToken);
    app.get("/protected-test", {
      preHandler: requirePermission(db, "records:read", verifyToken)
    }, async (request) => ({
      ok: true,
      tenantId: request.authContext?.membership.tenantId ?? null,
      actorId: request.authContext?.session.userId ?? null
    }));
    await app.ready();
  });

  afterAll(async () => { await app.close(); });

  it("disables the legacy local-password login route", async () => {
    const response = await app.inject({
      method: "POST", url: "/auth/login",
      payload: { email: "owner@example.test", password: "not-used" }
    });
    expect(response.statusCode).toBe(410);
    expect(response.json()).toEqual({ error: "Use Neon Auth sign-in" });
  });

  it("requires a verified Neon JWT and a tenant-scoped permission", async () => {
    const missing = await app.inject({ method: "GET", url: "/protected-test" });
    expect(missing.statusCode).toBe(401);
    const allowed = await app.inject({
      method: "GET", url: "/protected-test",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId }
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toEqual({ ok: true, tenantId, actorId: userId });
  });

  it("rejects an unverified or invalid bearer token", async () => {
    const response = await app.inject({
      method: "GET", url: "/protected-test",
      headers: { authorization: "Bearer invalid.invalid.invalid", "x-tenant-id": tenantId }
    });
    expect(response.statusCode).toBe(401);
  });

  it("returns the signed-in Neon user's profile and active memberships", async () => {
    const response = await app.inject({
      method: "GET", url: "/auth/me",
      headers: { authorization: `Bearer ${token}` }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      user: { id: userId, email: "owner@example.test", displayName: "Owner" },
      memberships: [{ tenantId, role: "owner" }]
    });
    expect(response.headers["cache-control"]).toContain("no-store");
  });

  it("rejects cross-tenant membership context", async () => {
    const response = await app.inject({
      method: "GET", url: "/auth/tenant-context",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": "33333333-3333-4333-8333-333333333333" }
    });
    expect(response.statusCode).toBe(403);
  });

  it("returns no memberships rather than granting access to an unassigned user", async () => {
    const noMembershipDb = makeDb({ membership: false });
    const noMembershipApp = await buildApp(noMembershipDb, verifyToken);
    const response = await noMembershipApp.inject({
      method: "GET", url: "/auth/me",
      headers: { authorization: `Bearer ${token}` }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().memberships).toEqual([]);
    await noMembershipApp.close();
  });

  it("does not allow local API logout to pretend to revoke Neon sessions", async () => {
    const response = await app.inject({ method: "POST", url: "/auth/logout" });
    expect(response.statusCode).toBe(204);
  });
});
