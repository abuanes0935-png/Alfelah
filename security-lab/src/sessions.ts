import { createSessionToken, hashSessionToken } from "./crypto.js";

export interface SqlResult<Row> {
  rows: Row[];
}
export interface SqlExecutor {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<SqlResult<Row>>;
}

export interface ActiveSession {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  expiresAt: Date;
}

/** Issue a random bearer token while persisting only its SHA-256 digest. */
export async function issueSession(
  db: SqlExecutor,
  userId: string,
  lifetimeMs = 12 * 60 * 60 * 1000
): Promise<{ token: string; expiresAt: Date }> {
  if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs < 60_000 || lifetimeMs > 30 * 24 * 60 * 60 * 1000) {
    throw new Error("Session lifetime must be between 1 minute and 30 days");
  }
  const token = createSessionToken();
  const expiresAt = new Date(Date.now() + lifetimeMs);
  const result = await db.query(
    `INSERT INTO user_sessions (user_id, token_hash, expires_at)
     SELECT id, $2, $3 FROM users WHERE id = $1 AND status = 'active'
     RETURNING id`,
    [userId, hashSessionToken(token), expiresAt]
  );
  if (result.rows.length !== 1) throw new Error("Cannot issue a session for an inactive or missing user");
  return { token, expiresAt };
}

/** Resolve only active, unexpired sessions belonging to active users. */
export async function resolveSession(
  db: SqlExecutor,
  token: string
): Promise<ActiveSession | null> {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const result = await db.query<{
    session_id: string;
    user_id: string;
    email_normalized: string;
    display_name: string;
    expires_at: Date | string;
  }>(
    `SELECT s.id AS session_id, u.id AS user_id, u.email_normalized, u.display_name, s.expires_at
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
        AND u.status = 'active'
      LIMIT 1`,
    [hashSessionToken(token)]
  );
  const row = result.rows[0];
  if (!row) return null;

  await db.query(
    "UPDATE user_sessions SET last_seen_at = now() WHERE id = $1 AND revoked_at IS NULL",
    [row.session_id]
  );
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    email: row.email_normalized,
    displayName: row.display_name,
    expiresAt: new Date(row.expires_at)
  };
}

/** Revoke one session by its raw token; only its digest is sent to SQL. */
export async function revokeSession(db: SqlExecutor, token: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return false;
  const result = await db.query(
    `UPDATE user_sessions
        SET revoked_at = now()
      WHERE token_hash = $1 AND revoked_at IS NULL
      RETURNING id`,
    [hashSessionToken(token)]
  );
  return result.rows.length === 1;
}
