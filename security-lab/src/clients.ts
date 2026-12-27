import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requirePermission, type NeonTokenVerifier } from "./auth.js";
import type { SqlExecutor } from "./sessions.js";

const clientSchema = z.object({
  name: z.string().trim().min(2).max(160),
  contactName: z.string().trim().max(160).optional().default(""),
  email: z.string().trim().email().max(254).optional().or(z.literal("")),
  phone: z.string().trim().max(40).optional().default(""),
  industry: z.string().trim().max(100).optional().default(""),
  notes: z.string().trim().max(4000).optional().default("")
}).strict();

const updateSchema = clientSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: "At least one field is required"
}).strict();

const idSchema = z.string().uuid();

function sendValidationError(reply: FastifyReply) {
  return reply.code(400).send({ error: "Invalid client data" });
}

export async function registerClientRoutes(
  app: FastifyInstance,
  db?: SqlExecutor,
  verifyToken?: NeonTokenVerifier
): Promise<void> {
  if (!db) {
    app.get("/clients", async (_request, reply) => reply.code(503).send({ error: "Service unavailable" }));
    app.post("/clients", async (_request, reply) => reply.code(503).send({ error: "Service unavailable" }));
    app.patch("/clients/:id", async (_request, reply) => reply.code(503).send({ error: "Service unavailable" }));
    app.delete("/clients/:id", async (_request, reply) => reply.code(503).send({ error: "Service unavailable" }));
    return;
  }

  app.get("/clients", {
    preHandler: requirePermission(db, "records:read", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const query = z.object({
      q: z.string().trim().max(100).optional().default(""),
      limit: z.coerce.number().int().min(1).max(100).optional().default(50)
    }).safeParse(request.query);
    if (!query.success) return sendValidationError(reply);
    const result = await db.query(
      `SELECT id, name, contact_name AS "contactName", email, phone, industry,
              notes, status, created_at AS "createdAt", updated_at AS "updatedAt"
         FROM public.clients
        WHERE tenant_id = $1 AND status <> 'archived'
          AND ($2 = '' OR name ILIKE '%' || $2 || '%' OR contact_name ILIKE '%' || $2 || '%' OR email ILIKE '%' || $2 || '%')
        ORDER BY updated_at DESC, name ASC
        LIMIT $3`,
      [context.membership.tenantId, query.data.q, query.data.limit]
    );
    return reply.send({ clients: result.rows });
  });

  app.post("/clients", {
    preHandler: requirePermission(db, "records:write", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const parsed = clientSchema.safeParse(request.body);
    if (!parsed.success) return sendValidationError(reply);
    const value = parsed.data;
    const result = await db.query(
      `WITH created AS (
         INSERT INTO public.clients
           (tenant_id, name, contact_name, email, phone, industry, notes, created_by, updated_by)
         VALUES ($1,$2,$3,NULLIF($4,''),$5,$6,$7,$8,$8)
         RETURNING id, tenant_id, name, contact_name AS "contactName", email, phone,
                   industry, notes, status, created_at AS "createdAt", updated_at AS "updatedAt"
       ), audit AS (
         INSERT INTO public.audit_events (tenant_id, actor_user_id, event_type, target_type, target_id, details)
         SELECT tenant_id, $8, 'client.created', 'client', id::text,
                jsonb_build_object('name', name)
           FROM created
       )
       SELECT id, name, "contactName", email, phone, industry, notes, status, "createdAt", "updatedAt"
         FROM created`,
      [context.membership.tenantId, value.name, value.contactName, value.email ?? "", value.phone, value.industry, value.notes, context.session.userId]
    );
    return reply.code(201).send({ client: result.rows[0] });
  });

  app.patch("/clients/:id", {
    preHandler: requirePermission(db, "records:write", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const params = z.object({ id: idSchema }).safeParse(request.params);
    const parsed = updateSchema.safeParse(request.body);
    if (!params.success || !parsed.success) return sendValidationError(reply);
    const v = parsed.data;
    const result = await db.query(
      `WITH updated AS (
         UPDATE public.clients SET
           name = COALESCE($3, name),
           contact_name = COALESCE($4, contact_name),
           email = CASE WHEN $5::boolean THEN NULLIF($6,'') ELSE email END,
           phone = COALESCE($7, phone),
           industry = COALESCE($8, industry),
           notes = COALESCE($9, notes),
           updated_by = $10, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND status <> 'archived'
         RETURNING id, tenant_id, name, contact_name AS "contactName", email, phone,
                   industry, notes, status, created_at AS "createdAt", updated_at AS "updatedAt"
       ), audit AS (
         INSERT INTO public.audit_events (tenant_id, actor_user_id, event_type, target_type, target_id, details)
         SELECT tenant_id, $10, 'client.updated', 'client', id::text,
                jsonb_build_object('changedFields', $11::jsonb)
           FROM updated
       )
       SELECT id, name, "contactName", email, phone, industry, notes, status, "createdAt", "updatedAt"
         FROM updated`,
      [context.membership.tenantId, params.data.id, v.name ?? null, v.contactName ?? null,
       Object.prototype.hasOwnProperty.call(v, "email"), v.email ?? "", v.phone ?? null,
       v.industry ?? null, v.notes ?? null, context.session.userId, JSON.stringify(Object.keys(v))]
    );
    if (!result.rows[0]) return reply.code(404).send({ error: "Client not found" });
    return reply.send({ client: result.rows[0] });
  });

  app.delete("/clients/:id", {
    preHandler: requirePermission(db, "records:write", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const params = z.object({ id: idSchema }).safeParse(request.params);
    if (!params.success) return sendValidationError(reply);
    const result = await db.query(
      `WITH archived AS (
         UPDATE public.clients SET status = 'archived', updated_by = $3, updated_at = now()
          WHERE tenant_id = $1 AND id = $2 AND status <> 'archived'
          RETURNING id, tenant_id, name
       ), audit AS (
         INSERT INTO public.audit_events (tenant_id, actor_user_id, event_type, target_type, target_id, details)
         SELECT tenant_id, $3, 'client.archived', 'client', id::text,
                jsonb_build_object('name', name)
           FROM archived
       )
       SELECT id FROM archived`,
      [context.membership.tenantId, params.data.id, context.session.userId]
    );
    if (!result.rows[0]) return reply.code(404).send({ error: "Client not found" });
    return reply.code(204).send();
  });
}
