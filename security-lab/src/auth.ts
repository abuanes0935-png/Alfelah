import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { appendAuditEvent } from "./audit.js";
import { z } from "zod";
import { hasPermission, type MembershipContext, type Permission } from "./authorization.js";
import type { ActiveSession, SqlExecutor } from "./sessions.js";
import { config } from "./config.js";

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
export type NeonTokenVerifier = (token: string) => Promise<JWTPayload | null>;

let remoteJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getRemoteJwks() {
  if (!config.NEON_AUTH_JWKS_URL || !config.NEON_AUTH_BASE_URL) return null;
  if (!remoteJwks) remoteJwks = createRemoteJWKSet(new URL(config.NEON_AUTH_JWKS_URL));
  return remoteJwks;
}

/** Verify Managed Better Auth JWTs against Neon JWKS; never trust decoded claims alone. */
export async function verifyNeonAccessToken(token: string): Promise<JWTPayload | null> {
  const jwks = getRemoteJwks();
  if (!jwks || !config.NEON_AUTH_BASE_URL) return null;
  try {
    const issuer = new URL(config.NEON_AUTH_BASE_URL).origin;
    const { payload } = await jwtVerify(token, jwks, {
      algorithms: ["EdDSA"],
      issuer,
      audience: issuer
    });
    if (typeof payload.sub !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.sub) ||
        typeof payload.exp !== "number") return null;
    return payload;
  } catch {
    return null;
  }
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || header.length > 8192) return null;
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(header);
  return match?.[1] ?? null;
}

async function membershipsFor(db: SqlExecutor, userId: string): Promise<MembershipRow[]> {
  const result = await db.query<{
    user_id: string; tenant_id: string; role: MembershipContext["role"];
    status: MembershipContext["status"]; tenant_name: string;
  }>(
    \`SELECT m.user_id, m.tenant_id, m.role, m.status, t.name AS tenant_name
       FROM public.tenant_memberships m
       JOIN public.tenants t ON t.id = m.tenant_id
      WHERE m.user_id = $1 AND m.status = 'active' AND t.status = 'active'
      ORDER BY t.name ASC\`,
    [userId]
  );
  return result.rows.map((row) => ({
    userId: row.user_id, tenantId: row.tenant_id, role: row.role,
    status: row.status, tenantName: row.tenant_name
  }));
}

async function membershipForTenant(
  db: SqlExecutor, userId: string, tenantId: string
): Promise<MembershipContext | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)) return null;
  const result = await db.query<MembershipContext>(
    \`SELECT m.user_id AS "userId", m.tenant_id AS "tenantId", m.role, m.status
       FROM public.tenant_memberships m
       JOIN public.tenants t ON t.id = m.tenant_id
      WHERE m.user_id = $1 AND m.tenant_id = $2
        AND m.status = 'active' AND t.status = 'active'
      LIMIT 1\`,
    [userId, tenantId]
  );
  return result.rows[0] ?? null;
}

async function syncNeonUser(db: SqlExecutor, neonUserId: string): Promise<ActiveSession | null> {
  const result = await db.query<{
    id: string; email_normalized: string; display_name: string;
  }>(
    \`INSERT INTO public.users (id, email_normalized, display_name)
     SELECT id, lower(email), name
       FROM neon_auth."user"
      WHERE id = $1 AND "emailVerified" IS TRUE AND banned IS NOT TRUE
     ON CONFLICT (id) DO UPDATE
       SET email_normalized = EXCLUDED.email_normalized,
           display_name = EXCLUDED.display_name,
           updated_at = now()
       WHERE public.users.status = 'active'
     RETURNING id, email_normalized, display_name\`,
    [neonUserId]
  );
  const user = result.rows[0];
  if (!user) return null;

  // A one-time, email-allowlisted first-owner bootstrap. It cannot claim an existing tenant.
  const allowedEmail = config.INITIAL_OWNER_EMAIL?.trim().toLowerCase();
  if (allowedEmail && user.email_normalized === allowedEmail) {
    const tenantName = config.INITIAL_TENANT_NAME;
    const created = await db.query<{ tenant_id: string }>(
      \`WITH bootstrap_lock AS (
         SELECT pg_advisory_xact_lock(hashtext('al-felah-digital-studio-first-owner'))
       ),
       first_tenant AS (
         INSERT INTO public.tenants (name)
         SELECT $2 FROM bootstrap_lock
          WHERE lower($3) = lower($4)
            AND NOT EXISTS (SELECT 1 FROM public.tenants)
         RETURNING id
       ),
       first_membership AS (
         INSERT INTO public.tenant_memberships (tenant_id, user_id, role, status)
         SELECT id, $1, 'owner', 'active' FROM first_tenant
         ON CONFLICT (tenant_id, user_id) DO NOTHING
         RETURNING tenant_id
       )
       INSERT INTO public.audit_events (tenant_id, actor_user_id, event_type)
       SELECT tenant_id, $1, 'tenant.initial_owner_created' FROM first_membership
       RETURNING tenant_id\`,
      [user.id, tenantName, user.email_normalized, allowedEmail]
    );
    if (created.rows.length) {
      // The bootstrap event is already recorded in the same SQL statement.
    }
  }

  return {
    sessionId: "neon-managed-auth",
    userId: user.id,
    email: user.email_normalized,
    displayName: user.display_name,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000)
  };
}

async function currentSession(
  db: SqlExecutor, request: FastifyRequest, verifyToken: NeonTokenVerifier
): Promise<ActiveSession | null> {
  const token = bearerToken(request);
  if (!token) return null;
  const payload = await verifyToken(token);
  if (!payload || typeof payload.sub !== "string") return null;
  return syncNeonUser(db, payload.sub);
}

/** Fastify preHandler for tenant-scoped routes; deny by default. */
export function requirePermission(
  db: SqlExecutor,
  permission: Permission,
  verifyToken: NeonTokenVerifier = verifyNeonAccessToken
) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    request.authContext = null;
    const session = await currentSession(db, request, verifyToken);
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

export async function registerAuthRoutes(
  app: FastifyInstance,
  db?: SqlExecutor,
  verifyToken: NeonTokenVerifier = verifyNeonAccessToken
): Promise<void> {
  const unavailable = async (_request: FastifyRequest, reply: FastifyReply) =>
    reply.code(503).send({ error: "Authentication service unavailable" });

  // Passwords are managed exclusively by Neon Auth. Do not accept local passwords here.
  app.post("/auth/login", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return reply.code(410).send({ error: "Use Neon Auth sign-in" });
  });

  app.get("/auth/me", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!db) return unavailable(request, reply);
    const session = await currentSession(db, request, verifyToken);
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
    const session = await currentSession(db, request, verifyToken);
    if (!session) return reply.code(401).send({ error: "Unauthorized" });
    const tenantId = request.headers["x-tenant-id"];
    if (typeof tenantId !== "string") return reply.code(400).send({ error: "Tenant context required" });
    const membership = await membershipForTenant(db, session.userId, tenantId);
    if (!membership) return reply.code(403).send({ error: "Forbidden" });
    return reply.send({ membership });
  });

  // Neon Auth owns the session cookie and revocation. The client must call auth.signOut().
  app.post("/auth/logout", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return reply.code(204).send();
  });
}
