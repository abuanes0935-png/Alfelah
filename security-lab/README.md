# Al-Felah Security Lab

An isolated, non-production API starter for testing baseline application controls. It is not connected to the public Studio website and does not contain customer data.

## Requirements

- Node.js 20 or newer
- npm

## Run locally

```bash
cd security-lab
npm install
cp .env.example .env
npm run dev
```

Check `http://localhost:3000/health`.

## Validate

```bash
npm test
npm run build
```

## Included baseline

- Strict environment-variable validation without logging secret values
- HTTP security headers through Fastify Helmet
- Explicit browser-origin allowlist
- Request body size limit
- Per-IP request rate limiting
- Generic error responses that do not expose stack traces
- Health endpoint and automated baseline tests
- PostgreSQL identity schema for tenants, users, tenant memberships, sessions, and audit events (`migrations/0001_identity_and_audit.sql`)

## Deliberate limitations

The SQL migration defines the identity and audit tables, but the API does **not** yet implement user registration/login, password hashing and verification, session issuance/revocation, role-based authorization, tenant-scoped database queries, enforced append-only audit writes, backups, or monitoring. The migration has not yet been applied or integration-tested against PostgreSQL. Do not connect it to real customer data or deploy it as a production application. Those controls require a separately reviewed implementation and tests before use.

The default CORS origin is local development only. Set production origins explicitly when a reviewed deployment is prepared. Do not put credentials, API keys, or production secrets in source control.
