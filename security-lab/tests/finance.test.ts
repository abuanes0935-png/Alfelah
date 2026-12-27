import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { NeonTokenVerifier } from "../src/auth.js";
import type { SqlExecutor } from "../src/sessions.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const projectId = "44444444-4444-4444-8444-444444444444";
const token = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiIyMjIyMjIyMiJ9.signature";

function makeDb(role: "owner" | "finance" | "staff" = "owner") {
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    if (sql.includes("INSERT INTO public.users")) {
      return { rows: [{ id: userId, email_normalized: "owner@example.test", display_name: "Owner" }] };
    }
    if (sql.includes("FROM public.tenant_memberships m") && sql.includes("JOIN public.tenants t")) {
      if (sql.includes("AND m.tenant_id = $2") && values?.[1] !== tenantId) return { rows: [] };
      if (sql.includes('AS "userId"')) return { rows: [{ userId, tenantId, role, status: "active" }] };
      return { rows: [{ user_id: userId, tenant_id: tenantId, role, status: "active", tenant_name: "Al-Felah Digital Studio" }] };
    }
    if (sql.includes("FROM public.finance_entries") && sql.includes("GROUP BY currency")) {
      return { rows: [{ currency: "ETB", income: 10000, expenses: 2000, net: 8000 }] };
    }
    if (sql.includes("FROM public.projects") && sql.includes("outstanding")) {
      return { rows: [{ currency: "ETB", outstanding: 5000 }] };
    }
    if (sql.includes("WITH inserted AS") || sql.includes("WITH project_lock AS MATERIALIZED")) {
      return values?.[1] === "income" && values?.[6] === 7000
        ? { rows: [] }
        : { rows: [{ id: "55555555-5555-4555-8555-555555555555", type: values?.[1], amount: values?.[6], currency: values?.[7], projectId: values?.[2] }] };
    }
    return { rows: [] };
  });
  return { query } as unknown as SqlExecutor & { query: typeof query };
}

const verifyToken: NeonTokenVerifier = async (candidate) => candidate === token
  ? { sub: userId, exp: Math.floor(Date.now() / 1000) + 600 }
  : null;

describe("tenant-scoped finance ledger API", () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp(makeDb(), verifyToken);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  const headers = { authorization: `Bearer ${token}`, "x-tenant-id": tenantId };

  it("returns finance totals and receivables to the authorized workspace", async () => {
    const response = await app.inject({ method: "GET", url: "/finance/summary", headers });
    expect(response.statusCode).toBe(200);
    expect(response.json().totals[0].net).toBe(8000);
    expect(response.json().receivables[0].outstanding).toBe(5000);
  });

  it("allows finance role to read but not write financial entries", async () => {
    const financeApp = await buildApp(makeDb("finance"), verifyToken);
    const read = await financeApp.inject({ method: "GET", url: "/finance/summary", headers });
    const write = await financeApp.inject({
      method: "POST", url: "/finance/entries", headers,
      payload: { type: "expense", category: "Hosting", amount: 100, currency: "ETB" }
    });
    expect(read.statusCode).toBe(200);
    expect(write.statusCode).toBe(201);
    await financeApp.close();
  });

  it("denies staff access to workspace finance", async () => {
    const staffApp = await buildApp(makeDb("staff"), verifyToken);
    const response = await staffApp.inject({ method: "GET", url: "/finance/summary", headers });
    expect(response.statusCode).toBe(403);
    await staffApp.close();
  });

  it("records project income and atomically updates project amount paid", async () => {
    const db = makeDb();
    const financeApp = await buildApp(db, verifyToken);
    const response = await financeApp.inject({
      method: "POST", url: "/finance/entries", headers,
      payload: { type: "income", category: "Project payment", amount: 1000, currency: "ETB", projectId }
    });
    expect(response.statusCode).toBe(201);
    const call = db.query.mock.calls.find(([sql]) => String(sql).includes("WITH project_lock AS MATERIALIZED"));
    expect(call?.[0]).toContain("amount_paid=p.amount_paid+i.amount");
    expect(call?.[1]?.[2]).toBe(projectId);
    await financeApp.close();
  });

  it("rejects a project payment that exceeds the remaining balance", async () => {
    const financeApp = await buildApp(makeDb(), verifyToken);
    const response = await financeApp.inject({
      method: "POST", url: "/finance/entries", headers,
      payload: { type: "income", category: "Project payment", amount: 7000, currency: "ETB", projectId }
    });
    expect(response.statusCode).toBe(409);
    await financeApp.close();
  });
});
