import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { appendAuditEvent } from "./audit.js";
import { z } from "zod";
import { hasPermission, type MembershipContext, type Permission } from "./authorization.js";
import { verifyPassword } from "./crypto.js";
import { issueSession, resolveSession, revokeSession, type ActiveSession, type SqlExecutor } from "./sessions.js";

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(1024)
}).strict();

export interface AuthenticatedTenantContext {
  session: ActiveSession;
  membership: MembershipContext;
}

declare module "fastify" {
  interface FastifyRequest {
    authContext: AuthenticatedTenantContext | null;
  }
}

type MembershipRow = MembershipContext & { tenantName: string };

const DUMMY_PASSWORD_HASH =
  "scrypt$16384$8$1$ABEiM0RVZneImaq7zN3u_w$RgZK2CmHnZnyYG80TZB2d_svUqLJLB-VJpPv25ln-i4ujw1HSDs5_uIWGgPBD0hUJkTFXo6j2iVbl1JakGmAimw";

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string") return null;
  const match = /^Bearer ([A-Za-z0-9_-]{40,60})$/.exec(header);
  return match?.[1] ?? null;
}

async function membershipsFor(db: SqlExecutor, userId: string): Promise<MembershipRow[]> {
  const result = await db.query<{
    user_id: string; tenant_id: string; role: MembershipContext["role"];
    status: MembershipContext["status"]; tenant_name: string;
  }>(
    `SELECT m.user_id, m.tenant_id, m.role, m.status, t.name AS tenant_name
       FROM tenant_memberships m
       JOIN tenants t ON t.id = m.tenant_id
      WHERE m.user_id = $1 AND m.status = 'active' AND t.status = 'active'
      ORDER BY t.name ASC`,
    [userId]
  );
  return result.rows.map((row) => ({
    userId: row.user_id, tenantId: row.tenant_id, role: row.role,
    status: row.status, tenantName: row.tenant_name
  }));
}

async function currentSession(db: SqlExecutor, request: FastifyRequest): Promise<ActiveSession | null> {
  const token = bearerToken(request);
  return token ? resolveSession(db, token) : null;
}

async function membershipForTenant(
  db: SqlExecutor, userId: string, tenantId: string
): Promise<MembershipContext | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)) return null;
  const result = await db.query<MembershipContext>(
    `SELECT m.user_id AS "userId", m.tenant_id AS "tenantId", m.role, m.status
       FROM tenant_memberships m
       JOIN tenants t ON t.id = m.tenant_id
      WHERE m.user_id = $1 AND m.tenant_id = $2
        AND m.status = 'active' AND t.status = 'active'
      LIMIT 1`,
    [userId, tenantId]
  );
  return result.rows[0] ?? null;
}

/** Fastify preHandler for tenant-scoped routes; deny by default. */
export function requirePermission(db: SqlExecutor, permission: Permission) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    request.authContext = null;
    const session = await currentSession(db, request);
    if (!session) {
      await reply.code(401).send({ error: "Unauthorized" });
      return;
    }
    const tenantId = request.headers["x-tenant-id"];
    if (typeof tenantId !== "string") {
      await reply.code(400).send({ error: "Tenant context required" });
      return;
    }
    const membership = await membershipForTenant(db, session.userId, tenantId);
    if (!membership || !hasPermission(membership, permission)) {
      await reply.code(403).send({ error: "Forbidden" });
      return;
    }
    request.authContext = { session, membership };
  };
}

export async function registerAuthRoutes(app: FastifyInstance, db?: SqlExecutor): Promise<void> {
  const unavailable = async (_request: FastifyRequest, reply: FastifyReply) =>
    reply.code(503).send({ error: "Authentication service unavailable" });

  app.post("/auth/login", {
    config: { rateLimit: { max: 5, timeWindow: "1 minute" } }
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!db) return unavailable(request, reply);
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid request" });

    const email = parsed.data.email.toLowerCase();
    const found = await db.query<{
      id: string; email_normalized: string; display_name: string; password_hash: string;
    }>(
      "SELECT id, email_normalized, display_name, password_hash FROM users WHERE email_normalized = $1 AND status = 'active' LIMIT 1",
      [email]
    );
    const user = found.rows[0];
    const passwordValid = await verifyPassword(
      parsed.data.password,
      user?.password_hash ?? DUMMY_PASSWORD_HASH
    );
    if (!user || !passwordValid) {
      return reply.code(401).send({ error: "Invalid email or password" });
    }

    const memberships = await membershipsFor(db, user.id);
    if (memberships.length === 0) return reply.code(403).send({ error: "No active organization membership" });

    const session = await issueSession(db, user.id);
    await appendAuditEvent(db, {
      actor: { userId: user.id },
      eventType: "auth.login"
    });
    return reply.code(200).send({
      accessToken: session.token,
      tokenType: "Bearer",
      expiresAt: session.expiresAt.toISOString(),
      user: { id: user.id, email: user.email_normalized, displayName: user.display_name },
      memberships
    });
  });

  app.get("/auth/me", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!db) return unavailable(request, reply);
    const session = await currentSession(db, request);
    if (!session) return reply.code(401).send({ error: "Unauthorized" });
    const memberships = await membershipsFor(db, session.userId);
    return reply.send({
      user: { id: session.userId, email: session.email, displayName: session.displayName },
      memberships,
      sessionExpiresAt: session.expiresAt.toISOString()
    });
  });

  app.get("/auth/tenant-context", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!db) return unavailable(request, reply);
    const session = await currentSession(db, request);
    if (!session) return reply.code(401).send({ error: "Unauthorized" });
    const tenantId = request.headers["x-tenant-id"];
    if (typeof tenantId !== "string") return reply.code(400).send({ error: "Tenant context required" });
    const membership = await membershipForTenant(db, session.userId, tenantId);
    if (!membership) return reply.code(403).send({ error: "Forbidden" });
    return reply.send({ membership });
  });

  app.post("/auth/logout", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!db) return unavailable(request, reply);
    const token = bearerToken(request);
    if (!token) return reply.code(204).send();
    const session = await resolveSession(db, token);
    const revoked = await revokeSession(db, token);
    if (session && revoked) {
      await appendAuditEvent(db, {
        actor: { userId: session.userId },
        eventType: "auth.logout"
      });
    }
    return reply.code(204).send();
  });
}
