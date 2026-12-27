import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { config } from "./config.js";
import { registerAuthRoutes, type NeonTokenVerifier, verifyNeonAccessToken } from "./auth.js";
import type { SqlExecutor } from "./sessions.js";
import { registerClientRoutes } from "./clients.js";
import { registerMemberRoutes } from "./members.js";
import { registerProjectRoutes } from "./projects.js";
import { registerFinanceRoutes } from "./finance.js";

export async function buildApp(
  db?: SqlExecutor,
  tokenVerifier: NeonTokenVerifier = verifyNeonAccessToken
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.NODE_ENV !== "test",
    bodyLimit: 1_048_576,
    trustProxy: false
  });

  app.decorateRequest("authContext", null);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"]
      }
    },
    crossOriginResourcePolicy: { policy: "same-origin" }
  });

  await app.register(cors, {
    origin(origin, callback) {
      if (!origin || config.corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: false,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Tenant-ID"]
  });

  await app.register(rateLimit, {
    global: true,
    max: 100,
    timeWindow: "1 minute",
    errorResponseBuilder: () => ({
      statusCode: 429,
      error: "Too many requests",
      message: "Please try again later."
    })
  });

  app.get("/health", {
    config: { rateLimit: { max: config.NODE_ENV === "test" ? 4 : 100, timeWindow: "1 minute" } }
  }, async () => ({
    status: "ok",
    service: "al-felah-security-lab"
  }));

  app.get("/ready", async (request, reply) => {
    if (!db) return reply.code(503).send({ status: "not_ready" });
    try {
      await db.query("SELECT 1 AS ok");
      return reply.send({ status: "ready" });
    } catch (error) {
      request.log.error({ err: error }, "Database readiness check failed");
      return reply.code(503).send({ status: "not_ready" });
    }
  });

  await registerAuthRoutes(app, db, tokenVerifier);
  await registerClientRoutes(app, db, tokenVerifier);
  await registerMemberRoutes(app, db, tokenVerifier);
  await registerProjectRoutes(app, db, tokenVerifier);
  await registerFinanceRoutes(app, db, tokenVerifier);

  app.setNotFoundHandler(async (_request, reply) => {
    return reply.code(404).send({ error: "Not Found" });
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error instanceof Error ? error : String(error) }, "Request failed");
    const candidate = error as { statusCode?: unknown; code?: unknown; message?: unknown };
    const candidateStatus = candidate.statusCode;
    const replyStatus = reply.statusCode;
    const isRateLimitError = String(candidate.code ?? "").includes("RATE_LIMIT")
      || /rate.?limit/i.test(String(candidate.message ?? ""));
    const statusCode = isRateLimitError
      ? 429
      : typeof candidateStatus === "number" && candidateStatus >= 400 && candidateStatus < 500
        ? candidateStatus
        : typeof replyStatus === "number" && replyStatus >= 400 && replyStatus < 500
          ? replyStatus
          : 500;
    return reply.code(statusCode).send({
      error: statusCode === 500 ? "Internal Server Error" : statusCode === 429 ? "Too many requests" : "Request Error",
      ...(statusCode === 429 ? { message: "Please try again later." } : {})
    });
  });

  return app;
}
