import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { NeonTokenVerifier } from "../src/auth.js";
import type { SqlExecutor } from "../src/sessions.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const projectId = "44444444-4444-4444-8444-444444444444";
const token = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiIyMjIyMjIyMiJ9.signature";

function makeDb() {
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    if (sql.includes("INSERT INTO public.users")) {
      return { rows: [{ id: userId, email_normalized: "owner@example.test", display_name: "Owner" }] };
    }
    if (sql.includes("FROM public.tenant_memberships m") && sql.includes("JOIN public.tenants t")) {
      if (sql.includes("AND m.tenant_id = $2") && values?.[1] !== tenantId) return { rows: [] };
      if (sql.includes('AS "userId"')) return { rows: [{ userId, tenantId, role: "owner", status: "active" }] };
      return { rows: [{ user_id: userId, tenant_id: tenantId, role: "owner", status: "active", tenant_name: "Al-Felah Digital Studio" }] };
    }
    if (sql.includes("WITH updated AS (UPDATE public.projects SET")) {
      return values?.[14] === true && values?.[8] === 6000
        ? { rows: [{ id: projectId, budget: 7000, amountPaid: 6000, currency: "ETB", status: "in_progress" }] }
        : { rows: [] };
    }
    if (sql.includes("WITH restored AS(UPDATE public.projects SET")) {
      return { rows: [{ id: projectId }] };
    }
    return { rows: [] };
  });
  return { query } as unknown as SqlExecutor & { query: typeof query };
}

const verifyToken: NeonTokenVerifier = async (candidate) => candidate === token
  ? { sub: userId, exp: Math.floor(Date.now() / 1000) + 600 }
  : null;

describe("project financial safeguards", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof makeDb>;

  beforeAll(async () => {
    db = makeDb();
    app = await buildApp(db, verifyToken);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  const headers = { authorization: `Bearer ${token}`, "x-tenant-id": tenantId };

  it("blocks financial edits unless the caller explicitly confirms them", async () => {
    const response = await app.inject({
      method: "PATCH", url: `/projects/${projectId}`, headers,
      payload: { budget: 0, amountPaid: 0, confirmFinancialChange: false }
    });
    expect(response.statusCode).toBe(404);
    const call = db.query.mock.calls.find(([sql]) => String(sql).includes("WITH updated AS (UPDATE public.projects SET"));
    expect(call?.[0]).toContain("$15::boolean");
    expect(call?.[1]?.[14]).toBe(false);
  });

  it("allows a financial edit only after explicit confirmation", async () => {
    const response = await app.inject({
      method: "PATCH", url: `/projects/${projectId}`, headers,
      payload: { budget: 7000, amountPaid: 6000, confirmFinancialChange: true }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().project.budget).toBe(7000);
    const call = db.query.mock.calls.filter(([sql]) => String(sql).includes("WITH updated AS (UPDATE public.projects SET")).at(-1);
    expect(call?.[1]?.[14]).toBe(true);
    expect(call?.[1]?.[13]).toBe(JSON.stringify(["serviceType", "description", "status", "budget", "amountPaid", "currency"]));
  });

  it("never allows a direct paid-amount edit, even when confirmed", async () => {
    const response = await app.inject({
      method: "PATCH", url: `/projects/${projectId}`, headers,
      payload: { budget: 7000, amountPaid: 5000, confirmFinancialChange: true }
    });
    expect(response.statusCode).toBe(404);
  });

  it("restores status without changing budget, paid amount, or currency", async () => {
    const response = await app.inject({
      method: "POST", url: `/projects/${projectId}/restore`, headers
    });
    expect(response.statusCode).toBe(200);
    const call = db.query.mock.calls.find(([sql]) => String(sql).includes("WITH restored AS(UPDATE public.projects SET"));
    expect(call?.[0]).toContain("status=COALESCE(archived_from_status,'lead')");
    expect(call?.[0]).not.toContain("budget=");
    expect(call?.[0]).not.toContain("amount_paid=");
    expect(call?.[0]).not.toContain("currency=");
  });
});
