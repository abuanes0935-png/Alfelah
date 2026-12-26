# Al-Felah Security Lab

An isolated API foundation for Al-Felah client application prototypes. It is separate from the public Studio website and must not be connected to real customer data until deployment controls are reviewed and verified.

## Requirements

- Node.js 20 or newer
- npm
- PostgreSQL 14+

## Run locally

```bash
cd security-lab
npm install
cp .env.example .env
# Set DATABASE_URL in your local environment to a dedicated PostgreSQL database.
npm run dev
```

Check `http://localhost:3000/health` for process liveness and `http://localhost:3000/ready` for database readiness. Readiness returns 503 unless the database is configured and reachable.

## Validate

```bash
npm test
npm run build
```

## Initial owner bootstrap

Apply `migrations/0001_identity_and_audit.sql` to a new, dedicated database first. Set these environment variables securely for a one-time bootstrap:

- `DATABASE_URL`
- `BOOTSTRAP_TENANT_NAME`
- `BOOTSTRAP_OWNER_EMAIL`
- `BOOTSTRAP_OWNER_NAME`
- `BOOTSTRAP_OWNER_PASSWORD` (12–1024 characters; do not put it in source control)

Then run:

```bash
npm run bootstrap:owner
```

The bootstrap uses a PostgreSQL advisory lock and refuses to run if any tenant already exists. It creates the first tenant, owner account, membership and audit event in one transaction. Remove the bootstrap environment variables immediately after success.

## Authentication API

- `POST /auth/login` — validates credentials, issues an opaque bearer token, and returns active tenant memberships.
- `GET /auth/me` — returns the authenticated user's profile and active memberships.
- `GET /auth/tenant-context` — returns the caller's active membership for the `X-Tenant-ID` header.
- `POST /auth/logout` — revokes the current bearer token.
- `requirePermission(db, permission)` — Fastify pre-handler for future tenant-scoped routes. It requires a valid bearer session, an active membership in the requested tenant, and an explicit role permission. It denies by default.

Send authenticated requests with `Authorization: Bearer <accessToken>`. Tenant-scoped routes must also require `X-Tenant-ID` and use `requirePermission` before querying tenant data. Every application SQL query must include the authenticated tenant ID; the middleware does not automatically scope arbitrary SQL.

## Included baseline

- Strict environment-variable validation without logging secret values
- HTTP security headers, explicit browser-origin allowlist and request body size limit
- Global and login-specific rate limiting
- Generic error responses that do not expose stack traces
- Scrypt password hashing and verification with unique salts
- Random session tokens; only SHA-256 digests are persisted
- Session resolution, expiry checks, last-seen updates and revocation
- Tenant membership and role-based authorization helpers (deny by default)
- PostgreSQL schema for tenants, users, memberships, sessions and append-only audit events
- Database trigger rejecting audit-event UPDATE/DELETE
- Automated route, authorization, cryptography, build and disposable-PostgreSQL migration checks

## Deliberate limitations

This iteration wires login, logout, session validation, user membership lookup and reusable permission middleware. It does **not** yet provide invitations, password reset/MFA, tenant-scoped business CRUD routes, automated backups, restore drills, production monitoring, or incident response. It is not a production-ready client application. Do not connect it to real customer data or deploy it as production-secure until those controls are implemented, reviewed and tested.

The default CORS origin is local development only. Set production origins explicitly when a reviewed deployment is prepared. Never commit credentials, API keys, access tokens or production secrets.
