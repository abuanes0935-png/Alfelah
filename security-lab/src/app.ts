import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { config } from "./config.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.NODE_ENV !== "test",
    bodyLimit: 1_048_576,
    trustProxy: false
  });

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
      // Requests without Origin are non-browser clients; browser origins must be allowlisted.
      if (!origin || config.corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: false,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"]
  });

  await app.register(rateLimit, {
    global: true,
    max: config.NODE_ENV === "test" ? 5 : 100,
    timeWindow: "1 minute",
    errorResponseBuilder: () => ({
      error: "Too many requests",
      message: "Please try again later."
    })
  });

  app.get("/health", async () => ({
    status: "ok",
    service: "al-felah-security-lab"
  }));

  // Isolated route to verify route-level throttling in automated tests only.
  if (config.NODE_ENV === "test") {
    app.get("/__test/rate-limit", {
      config: { rateLimit: { max: 1, timeWindow: "1 minute" } }
    }, async () => ({ status: "ok" }));
  }

  app.setNotFoundHandler(async (_request, reply) => {
    return reply.code(404).send({ error: "Not Found" });
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, "Request failed");
    const candidate = error as { statusCode?: unknown; code?: unknown };
    const candidateStatus = candidate.statusCode;
    const replyStatus = reply.statusCode;
    const isRateLimitError = String(candidate.code ?? "").includes("RATE_LIMIT")
      || /rate.?limit/i.test(error.message);
    const statusCode = isRateLimitError
      ? 429
      : typeof candidateStatus === "number" && candidateStatus >= 400 && candidateStatus < 500
        ? candidateStatus
        : typeof replyStatus === "number" && replyStatus >= 400 && replyStatus < 500
          ? replyStatus
          : 500;
    return reply.code(statusCode).send({
      error: statusCode === 500 ? "Internal Server Error" : "Request Error"
    });
  });

  return app;
}
