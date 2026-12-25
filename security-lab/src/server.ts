import { Pool } from "pg";
import { buildApp } from "./app.js";
import { config } from "./config.js";
import type { SqlExecutor } from "./sessions.js";

if (config.NODE_ENV === "production" && !config.DATABASE_URL) {
  throw new Error("DATABASE_URL is required in production");
}

const pool = config.DATABASE_URL ? new Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000
}) : undefined;

const db: SqlExecutor | undefined = pool ? {
  query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
    const result = await pool.query(text, values ? [...values] : []);
    return { rows: result.rows as Row[] };
  }
} : undefined;

const app = await buildApp(db);

try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.log.error({ err: error }, "Server startup failed");
  await pool?.end();
  process.exitCode = 1;
}

const shutdown = async () => {
  await app.close();
  await pool?.end();
};
process.once("SIGINT", () => { void shutdown(); });
process.once("SIGTERM", () => { void shutdown(); });
