import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { requirePermission, type NeonTokenVerifier } from "./auth.js";
import type { SqlExecutor } from "./sessions.js";

const assignSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["admin", "manager", "staff", "finance", "viewer"])
}).strict();

const updateSchema = z.object({
  role: z.enum(["admin", "manager", "staff", "finance", "viewer"]).optional(),
  status: z.enum(["active", "suspended", "revoked"]).optional()
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "At least one membership field is required"
});

const userIdSchema = z.string().uuid();

function invalid(reply: FastifyReply) {
  return reply.code(400).send({ error: "Invalid membership data" });
}

export async function registerMemberRoutes(
  app: FastifyInstance,
  db?: SqlExecutor,
  verifyToken?: NeonTokenVerifier
): Promise<void> {
  if (!db) {
    app.get("/members", async (_request, reply) => reply.code(503).send({ error: "Service unavailable" }));
    app.post("/members", async (_request, reply) => reply.code(503).send({ error: "Service unavailable" }));
    app.patch("/members/:userId", async (_request, reply) => reply.code(503).send({ error: "Service unavailable" }));
    return;
  }

  app.get("/members", {
    preHandler: requirePermission(db, "members:manage", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const result = await db.query(
      `SELECT m.user_id AS "userId", u.display_name AS "displayName",
              u.email_normalized AS email, m.role, m.status,
              m.created_at AS "createdAt"
         FROM public.tenant_memberships m
         JOIN public.users u ON u.id = m.user_id
        WHERE m.tenant_id = $1
        ORDER BY CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END,
                 u.display_name ASC`,
      [context.membership.tenantId]
    );
    return reply.send({ members: result.rows });
  });

  app.post("/members", {
    preHandler: requirePermission(db, "members:manage", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const parsed = assignSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply);
    if (parsed.data.role === "admin" && context.membership.role !== "owner") {
      return reply.code(403).send({ error: "Only the workspace owner can assign admin access" });
    }
    const email = parsed.data.email.toLowerCase();
    const user = await db.query<{ id: string }>(
      `SELECT id FROM public.users
        WHERE email_normalized = $1 AND status = 'active'
        LIMIT 1`,
      [email]
    );
    if (!user.rows[0]) {
      return reply.code(404).send({ error: "Account not found. The person must sign up and verify their email first." });
    }
    if (user.rows[0].id === context.session.userId) {
      return reply.code(409).send({ error: "You already have access to this workspace." });
    }
    const result = await db.query(
      `WITH assigned AS (
         INSERT INTO public.tenant_memberships (tenant_id, user_id, role, status)
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT (tenant_id, user_id) DO UPDATE
           SET role = EXCLUDED.role, status = 'active'
         WHERE public.tenant_memberships.role <> 'owner'
         RETURNING tenant_id, user_id, role, status, created_at
       ), audit AS (
         INSERT INTO public.audit_events
           (tenant_id, actor_user_id, event_type, target_type, target_id, details)
         SELECT tenant_id, $4, 'member.assigned', 'membership', user_id::text,
                jsonb_build_object('email', $5::text, 'role', role, 'status', status)
           FROM assigned
         RETURNING id
       )
       SELECT a.user_id AS "userId", u.display_name AS "displayName",
              u.email_normalized AS email, a.role, a.status,
              a.created_at AS "createdAt"
         FROM assigned a
         JOIN public.users u ON u.id = a.user_id
         CROSS JOIN (SELECT count(*) FROM audit) audit_count`,
      [context.membership.tenantId, user.rows[0].id, parsed.data.role, context.session.userId, email]
    );
    if (!result.rows[0]) return reply.code(409).send({ error: "The workspace owner cannot be reassigned." });
    return reply.code(201).send({ member: result.rows[0] });
  });

  app.patch("/members/:userId", {
    preHandler: requirePermission(db, "members:manage", verifyToken)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const context = request.authContext;
    if (!context) return reply.code(401).send({ error: "Unauthorized" });
    const params = z.object({ userId: userIdSchema }).safeParse(request.params);
    const parsed = updateSchema.safeParse(request.body);
    if (!params.success || !parsed.success) return invalid(reply);
    if (parsed.data.role === "admin" && context.membership.role !== "owner") {
      return reply.code(403).send({ error: "Only the workspace owner can assign admin access" });
    }
    if (params.data.userId === context.session.userId) {
      return reply.code(409).send({ error: "You cannot change your own workspace access." });
    }
    const result = await db.query(
      `WITH updated AS (
         UPDATE public.tenant_memberships
            SET role = COALESCE($3, role),
                status = COALESCE($4, status)
          WHERE tenant_id = $1 AND user_id = $2 AND role <> 'owner'
            AND ($5::text = 'owner' OR role <> 'admin')
          RETURNING tenant_id, user_id, role, status
       ), audit AS (
         INSERT INTO public.audit_events
           (tenant_id, actor_user_id, event_type, target_type, target_id, details)
         SELECT tenant_id, $6, 'member.updated', 'membership', user_id::text,
                jsonb_build_object('role', role, 'status', status)
           FROM updated
         RETURNING id
       )
       SELECT m.user_id AS "userId", u.display_name AS "displayName",
              u.email_normalized AS email, m.role, m.status
         FROM updated m
         JOIN public.users u ON u.id = m.user_id
         CROSS JOIN (SELECT count(*) FROM audit) audit_count`,
      [context.membership.tenantId, params.data.userId, parsed.data.role ?? null,
       parsed.data.status ?? null, context.membership.role, context.session.userId]
    );
    if (!result.rows[0]) {
      return reply.code(404).send({ error: "Member not found or not editable." });
    }
    return reply.send({ member: result.rows[0] });
  });
}
