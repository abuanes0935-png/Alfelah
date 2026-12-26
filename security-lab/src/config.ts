import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.string().url().optional(),
  NEON_AUTH_BASE_URL: z.string().url().optional(),
  NEON_AUTH_JWKS_URL: z.string().url().optional(),
  INITIAL_OWNER_EMAIL: z.string().email().max(254).optional(),
  INITIAL_TENANT_NAME: z.string().min(1).max(160).default("Al-Felah Digital Studio")
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  throw new Error(\`Invalid environment configuration: \${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}\`);
}

if (parsed.data.NODE_ENV === "production" &&
    (!parsed.data.NEON_AUTH_BASE_URL || !parsed.data.NEON_AUTH_JWKS_URL)) {
  throw new Error("NEON_AUTH_BASE_URL and NEON_AUTH_JWKS_URL are required in production");
}

export const config = {
  ...parsed.data,
  corsOrigins: parsed.data.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean)
};
