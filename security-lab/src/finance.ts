import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { requirePermission, type NeonTokenVerifier } from "./auth.js";
import type { SqlExecutor } from "./sessions.js";

const createSchema = z.object({
  type: z.enum(["income", "expense"]),
  category: z.string().trim().min(2).max(100),
  description: z.string().trim().max(2000).optional().default(""),
  amount: z.coerce.number().positive().max(999999999999).refine(v => Math.abs(v * 100 - Math.round(v * 100)) < 1e-8, "Use no more than two decimal places"),
  currency: z.enum(["ETB", "USD", "SAR"]),
  clientId: z.string().uuid().nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
  paymentMethod: z.string().trim().max(40).optional().default(""),
  reference: z.string().trim().max(120).optional().default(""),
  occurredOn: z.string().date().optional()
}).strict();

const querySchema = z.object({
  type: z.enum(["income", "expense"]).optional(),
  currency: z.enum(["ETB", "USD", "SAR"]).optional(),
  q: z.string().trim().max(100).optional().default(""),
  from: z.string().date().optional(),
  to: z.string().date().optional()
}).refine(v => !v.from || !v.to || v.from <= v.to);

function invalid(reply: FastifyReply) {
  return reply.code(400).send({ error: "Invalid finance entry data" });
}

export async function registerFinanceRoutes(
  app: FastifyInstance,
  db?: SqlExecutor,
  verifyToken?: NeonTokenVerifier
): Promise<void> {
  if (!db) {
    app.get("/finance/entries", async (_q, r) => r.code(503).send({ error: "Service unavailable" }));
    app.get("/finance/summary", async (_q, r) => r.code(503).send({ error: "Service unavailable" }));
    app.get("/finance/audit", async (_q, r) => r.code(503).send({ error: "Service unavailable" }));
    app.post("/finance/entries", async (_q, r) => r.code(503).send({ error: "Service unavailable" }));
    return;
  }

  app.get("/finance/entries", {
    preHandler: requirePermission(db, "billing:read", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success) return invalid(reply);
    const v = parsed.data;
    const result = await db.query(
      `SELECT f.id, f.entry_type AS "type", f.category, f.description,
              f.amount::float8 AS amount, f.currency, f.client_id AS "clientId",
              c.name AS "clientName", f.project_id AS "projectId",
              p.name AS "projectName", f.payment_method AS "paymentMethod",
              f.reference, f.occurred_on AS "occurredOn", f.created_at AS "createdAt"
         FROM public.finance_entries f
         LEFT JOIN public.clients c ON c.id=f.client_id AND c.tenant_id=f.tenant_id
         LEFT JOIN public.projects p ON p.id=f.project_id AND p.tenant_id=f.tenant_id
        WHERE f.tenant_id=$1
          AND ($2::text IS NULL OR f.entry_type=$2)
          AND ($3::text IS NULL OR f.currency=$3)
          AND ($4='' OR f.category ILIKE '%'||$4||'%' OR f.description ILIKE '%'||$4||'%' OR COALESCE(c.name,'') ILIKE '%'||$4||'%' OR COALESCE(p.name,'') ILIKE '%'||$4||'%' OR f.reference ILIKE '%'||$4||'%')
          AND ($5::date IS NULL OR f.occurred_on >= $5)
          AND ($6::date IS NULL OR f.occurred_on <= $6)
        ORDER BY f.occurred_on DESC, f.created_at DESC LIMIT 200`,
      [context.membership.tenantId, v.type ?? null, v.currency ?? null, v.q, v.from ?? null, v.to ?? null]
    );
    return reply.send({ entries: result.rows });
  });

  app.get("/finance/audit", {
    preHandler: requirePermission(db, "billing:read", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const parsed = z.object({
      from: z.string().date().optional(),
      to: z.string().date().optional(),
      q: z.string().trim().max(100).optional().default("")
    }).refine(v => !v.from || !v.to || v.from <= v.to).safeParse(request.query);
    if (!parsed.success) return invalid(reply);
    const v = parsed.data;
    const result = await db.query(
      `SELECT a.id, a.event_type AS "eventType", a.target_type AS "targetType",
              a.target_id AS "targetId", a.details, a.created_at AS "createdAt",
              COALESCE(u.display_name, 'Workspace user') AS "actorName"
         FROM public.audit_events a
         LEFT JOIN public.users u ON u.id=a.actor_user_id
        WHERE a.tenant_id=$1
          AND a.event_type LIKE 'finance.%'
          AND ($2::date IS NULL OR a.created_at::date >= $2)
          AND ($3::date IS NULL OR a.created_at::date <= $3)
          AND ($4='' OR a.event_type ILIKE '%'||$4||'%' OR COALESCE(u.display_name,'') ILIKE '%'||$4||'%' OR COALESCE(a.target_id,'') ILIKE '%'||$4||'%')
        ORDER BY a.created_at DESC, a.id DESC LIMIT 200`,
      [context.membership.tenantId, v.from ?? null, v.to ?? null, v.q]
    );
    return reply.send({ events: result.rows });
  });

  app.get("/finance/summary", {
    preHandler: requirePermission(db, "billing:read", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const result = await db.query(
      `SELECT currency,
              COALESCE(SUM(amount) FILTER (WHERE entry_type='income'),0)::float8 AS income,
              COALESCE(SUM(amount) FILTER (WHERE entry_type='expense'),0)::float8 AS expenses,
              (COALESCE(SUM(amount) FILTER (WHERE entry_type='income'),0)-COALESCE(SUM(amount) FILTER (WHERE entry_type='expense'),0))::float8 AS net
         FROM public.finance_entries
        WHERE tenant_id=$1
        GROUP BY currency
        ORDER BY currency`,
      [context.membership.tenantId]
    );
    const receivables = await db.query(
      `SELECT currency, COALESCE(SUM(budget-amount_paid),0)::float8 AS outstanding
         FROM public.projects
        WHERE tenant_id=$1 AND status<>'archived' AND budget>amount_paid
        GROUP BY currency ORDER BY currency`,
      [context.membership.tenantId]
    );
    return reply.send({ totals: result.rows, receivables: receivables.rows });
  });

  app.post("/finance/entries", {
    preHandler: requirePermission(db, "billing:write", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply);
    const v = parsed.data;
    const result = await db.query(
      `WITH project_lock AS MATERIALIZED (
         SELECT id, client_id, budget, amount_paid, currency
           FROM public.projects
          WHERE tenant_id=$1 AND id=$3
          FOR UPDATE
       ), client_lock AS MATERIALIZED (
         SELECT id FROM public.clients
          WHERE tenant_id=$1 AND id=$4 AND status<>'archived'
          FOR UPDATE
       ), inserted AS (
         INSERT INTO public.finance_entries
           (tenant_id,entry_type,category,description,amount,currency,client_id,project_id,payment_method,reference,occurred_on,created_by)
         SELECT $1,$2,$5,$6,$7,$8,COALESCE($4,(SELECT client_id FROM project_lock)),$3,$9,$10,COALESCE($11::date,CURRENT_DATE),$12
          WHERE ($3::uuid IS NULL OR EXISTS(
            SELECT 1 FROM project_lock
             WHERE currency=$8 AND ($2<>'income' OR amount_paid+$7<=budget)
          ))
            AND ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM client_lock cl WHERE cl.id=$4 AND ($3::uuid IS NULL OR cl.id=(SELECT client_id FROM project_lock))))
         RETURNING *
       ), updated_project AS (
         UPDATE public.projects p
            SET amount_paid=p.amount_paid+i.amount,updated_by=$12,updated_at=now()
           FROM inserted i
          WHERE i.entry_type='income' AND i.project_id=p.id AND p.tenant_id=$1
         RETURNING p.id
       ), audit AS (
         INSERT INTO public.audit_events(tenant_id,actor_user_id,event_type,target_type,target_id,details)
         SELECT tenant_id,$12,'finance.entry_created','finance_entry',id::text,
                jsonb_build_object('type',entry_type,'category',category,'amount',amount,'currency',currency,'projectId',project_id)
           FROM inserted
       )
       SELECT id,entry_type AS type,category,description,amount::float8 AS amount,currency,
              client_id AS "clientId",project_id AS "projectId",payment_method AS "paymentMethod",
              reference,occurred_on AS "occurredOn"
         FROM inserted`,
      [context.membership.tenantId,v.type,v.projectId??null,v.clientId??null,v.category,v.description,v.amount,v.currency,v.paymentMethod,v.reference,v.occurredOn??null,context.session.userId]
    );
    if (!result.rows[0]) return reply.code(409).send({ error: "Could not save entry. Check the client, project, currency, and remaining project balance." });
    return reply.code(201).send({ entry: result.rows[0] });
  });
}
