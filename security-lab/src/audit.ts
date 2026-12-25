import type { SqlExecutor } from "./sessions.js";

export interface AuditActorContext {
  userId: string;
  tenantId?: string;
}

export interface AuditEventInput {
  actor: AuditActorContext;
  eventType: string;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
}

/**
 * Append a structured audit event. Call from the same transaction as the
 * business mutation when the caller needs atomic audit + data consistency.
 * Never put passwords, bearer tokens, session IDs, or secrets in details.
 */
export async function appendAuditEvent(
  db: SqlExecutor,
  event: AuditEventInput
): Promise<void> {
  if (!/^[a-z][a-z0-9_.:-]{2,99}$/.test(event.eventType)) {
    throw new Error("Invalid audit event type");
  }
  if (!event.actor.userId.trim()) throw new Error("Audit actor is required");
  if (event.actor.tenantId !== undefined && !event.actor.tenantId.trim()) {
    throw new Error("Audit tenant cannot be empty");
  }
  const details = event.details ?? {};
  if (Array.isArray(details) || typeof details !== "object") {
    throw new Error("Audit details must be an object");
  }
  await db.query(
    `INSERT INTO audit_events
       (tenant_id, actor_user_id, event_type, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      event.actor.tenantId ?? null,
      event.actor.userId,
      event.eventType,
      event.targetType ?? null,
      event.targetId ?? null,
      JSON.stringify(details)
    ]
  );
}
