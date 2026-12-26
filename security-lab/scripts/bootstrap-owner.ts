import "dotenv/config";
import { Pool } from "pg";
import { hashPassword } from "../src/crypto.js";

const required = ["DATABASE_URL", "BOOTSTRAP_TENANT_NAME", "BOOTSTRAP_OWNER_EMAIL", "BOOTSTRAP_OWNER_NAME", "BOOTSTRAP_OWNER_PASSWORD"] as const;
for (const key of required) {
  if (!process.env[key]) throw new Error(`${key} is required`);
}
const password = process.env.BOOTSTRAP_OWNER_PASSWORD!;
if (password.length < 12 || password.length > 1024) {
  throw new Error("BOOTSTRAP_OWNER_PASSWORD must be between 12 and 1024 characters");
}
const email = process.env.BOOTSTRAP_OWNER_EMAIL!.trim().toLowerCase();
const tenantName = process.env.BOOTSTRAP_TENANT_NAME!.trim();
const ownerName = process.env.BOOTSTRAP_OWNER_NAME!.trim();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error("BOOTSTRAP_OWNER_EMAIL is invalid");
if (!tenantName || tenantName.length > 160) throw new Error("BOOTSTRAP_TENANT_NAME must be 1–160 characters");
if (!ownerName || ownerName.length > 160) throw new Error("BOOTSTRAP_OWNER_NAME must be 1–160 characters");

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('al-felah-initial-owner-bootstrap'))");
  const existing = await client.query<{ has_tenants: boolean }>("SELECT EXISTS (SELECT 1 FROM tenants) AS has_tenants");
  if (existing.rows[0]?.has_tenants) throw new Error("Bootstrap refused: a tenant already exists");
  const tenant = await client.query<{ id: string }>(
    "INSERT INTO tenants (name) VALUES ($1) RETURNING id",
    [tenantName]
  );
  const user = await client.query<{ id: string }>(
    "INSERT INTO users (email_normalized, display_name, password_hash) VALUES ($1, $2, $3) RETURNING id",
    [email, ownerName, await hashPassword(password)]
  );
  await client.query(
    "INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES ($1, $2, 'owner')",
    [tenant.rows[0]!.id, user.rows[0]!.id]
  );
  await client.query(
    "INSERT INTO audit_events (tenant_id, actor_user_id, event_type) VALUES ($1, $2, 'tenant.initial_owner_created')",
    [tenant.rows[0]!.id, user.rows[0]!.id]
  );
  await client.query("COMMIT");
  process.stdout.write("Initial owner account created. Remove bootstrap environment variables now.\n");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
