import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { NeonTokenVerifier } from "../src/auth.js";
import type { SqlExecutor } from "../src/sessions.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const ownerId = "22222222-2222-4222-8222-222222222222";
const memberId = "33333333-3333-4333-8333-333333333333";
const token = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiIyMjIyMjIyMiJ9.signature";

function makeDb(actorRole: "owner" | "admin" | "staff" = "owner") {
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    if (sql.includes("INSERT INTO public.users")) {
      return { rows: [{ id: ownerId, email_normalized: "owner@example.test", display_name: "Workspace Owner" }] };
    }
    if (sql.includes("FROM public.tenant_memberships m") && sql.includes("JOIN public.tenants t")) {
      if (sql.includes("AND m.tenant_id = $2")) {
        return { rows: [{ userId: ownerId, tenantId, role: actorRole, status: "active" }] };
      }
      return { rows: [{ user_id: ownerId, tenant_id: tenantId, role: actorRole, status: "active", tenant_name: "Al-Felah Digital Studio" }] };
    }
    if (sql.includes("SELECT id FROM public.users")) {
      return { rows: [{ id: memberId }] };
    }
    if (sql.includes("ORDER BY CASE WHEN m.role = 'owner'")) {
      return { rows: [{ userId: ownerId, displayName: "Workspace Owner", email: "owner@example.test", role: "owner", status: "active" }] };
    }
    if (sql.includes("WITH assigned AS")) {
      return { rows: [{ userId: memberId, displayName: "New Member", email: "new@example.test", role: "staff", status: "active" }] };
    }
    if (sql.includes("WITH updated AS")) {
      return { rows: [{ userId: memberId, displayName: "New Member", email: "new@example.test", role: "finance", status: "active" }] };
    }
    return { rows: [] };
  });
  return { query } as unknown as SqlExecutor & { query: typeof query };
}

const verifyToken: NeonTokenVerifier = async (candidate) => candidate === token
  ? { sub: ownerId, exp: Math.floor(Date.now() / 1000) + 600 }
  : null;

describe("tenant member management API", () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp(makeDb(), verifyToken);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  it("lists only members of the selected tenant for workspace administrators", async () => {
    const response = await app.inject({
      method: "GET", url: "/members",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().members[0].role).toBe("owner");
  });

  it("assigns an existing verified account and writes an audit event", async () => {
    const db = makeDb();
    const memberApp = await buildApp(db, verifyToken);
    const response = await memberApp.inject({
      method: "POST", url: "/members",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId },
      payload: { email: "new@example.test", role: "staff" }
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().member.role).toBe("staff");
    const call = db.query.mock.calls.find(([sql]) => String(sql).includes("WITH assigned AS"));
    expect(call?.[0]).toContain("INSERT INTO public.audit_events");
    expect(call?.[1]?.[0]).toBe(tenantId);
    await memberApp.close();
  });

  it("does not allow staff to list or manage workspace members", async () => {
    const staffApp = await buildApp(makeDb("staff"), verifyToken);
    const response = await staffApp.inject({
      method: "GET", url: "/members",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId }
    });
    expect(response.statusCode).toBe(403);
    await staffApp.close();
  });

  it("does not allow admins to grant admin access", async () => {
    const adminApp = await buildApp(makeDb("admin"), verifyToken);
    const response = await adminApp.inject({
      method: "POST", url: "/members",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId },
      payload: { email: "new@example.test", role: "admin" }
    });
    expect(response.statusCode).toBe(403);
    await adminApp.close();
  });

  it("prevents an administrator from changing their own access", async () => {
    const response = await app.inject({
      method: "PATCH", url: `/members/${ownerId}`,
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId },
      payload: { status: "suspended" }
    });
    expect(response.statusCode).toBe(409);
  });

  it("rejects an attempt to assign the protected owner role", async () => {
    const response = await app.inject({
      method: "POST", url: "/members",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId },
      payload: { email: "new@example.test", role: "owner" }
    });
    expect(response.statusCode).toBe(400);
  });
});
