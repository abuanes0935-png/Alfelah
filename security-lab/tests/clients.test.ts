import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { NeonTokenVerifier } from "../src/auth.js";
import type { SqlExecutor } from "../src/sessions.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const clientId = "33333333-3333-4333-8333-333333333333";
const token = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiIyMjIyMjIyMiJ9.signature";

function makeDb(role: "owner" | "staff" = "owner") {
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    if (sql.includes("INSERT INTO public.users")) {
      return { rows: [{ id: userId, email_normalized: "owner@example.test", display_name: "Owner" }] };
    }
    if (sql.includes("FROM public.tenant_memberships m") && sql.includes("JOIN public.tenants t")) {
      if (sql.includes("AND m.tenant_id = $2") && values?.[1] !== tenantId) return { rows: [] };
      if (sql.includes('AS "userId"')) return { rows: [{ userId, tenantId, role, status: "active" }] };
      return { rows: [{ user_id: userId, tenant_id: tenantId, role, status: "active", tenant_name: "Al-Felah Digital Studio" }] };
    }
    if (sql.includes("FROM public.clients") && sql.includes("SELECT id, name")) {
      return { rows: [{ id: clientId, name: "Sample Client", contactName: "A. Contact", email: null, phone: "", industry: "", notes: "", status: "active" }] };
    }
    if (sql.includes("WITH created AS")) {
      return { rows: [{ id: clientId, name: "New Client", contactName: "", email: null, phone: "", industry: "", notes: "", status: "active" }] };
    }
    return { rows: [] };
  });
  return { query } as unknown as SqlExecutor & { query: typeof query };
}

const verifyToken: NeonTokenVerifier = async (candidate) => candidate === token
  ? { sub: userId, exp: Math.floor(Date.now() / 1000) + 600 }
  : null;

describe("tenant-scoped client API", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof makeDb>;

  beforeAll(async () => {
    db = makeDb();
    app = await buildApp(db, verifyToken);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it("lists clients only within the authenticated tenant", async () => {
    const response = await app.inject({
      method: "GET", url: "/clients",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().clients[0].id).toBe(clientId);
    const call = db.query.mock.calls.find(([sql]) => String(sql).includes("FROM public.clients"));
    expect(call?.[1]?.[0]).toBe(tenantId);
  });

  it("creates a client and writes its audit event in the same SQL statement", async () => {
    const response = await app.inject({
      method: "POST", url: "/clients",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId },
      payload: { name: "New Client", contactName: "A Contact", email: "contact@example.test" }
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().client.id).toBe(clientId);
    const call = db.query.mock.calls.find(([sql]) => String(sql).includes("WITH created AS"));
    expect(call?.[0]).toContain("INSERT INTO public.audit_events");
    expect(call?.[1]?.[0]).toBe(tenantId);
  });

  it("rejects invalid client payloads", async () => {
    const response = await app.inject({
      method: "POST", url: "/clients",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId },
      payload: { name: "x", unexpected: "field" }
    });
    expect(response.statusCode).toBe(400);
  });

  it("denies staff access to the full client directory", async () => {
    const staffDb = makeDb("staff");
    const staffApp = await buildApp(staffDb, verifyToken);
    const response = await staffApp.inject({
      method: "GET", url: "/clients",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId }
    });
    expect(response.statusCode).toBe(403);
    await staffApp.close();
  });

  it("requires an authenticated tenant context", async () => {
    const response = await app.inject({ method: "GET", url: "/clients" });
    expect(response.statusCode).toBe(401);
  });
});
