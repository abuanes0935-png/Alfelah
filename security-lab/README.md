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
- Scrypt password-hashing and verification primitives with unique salts
- Deny-by-default role policy helpers with explicit tenant-boundary and record-owner checks (unit-tested; not yet wired into authenticated routes or SQL queries)
- Cryptographically random opaque session-token generation and SHA-256 token digests
- Database trigger that rejects updates/deletes to audit events

## Deliberate limitations

The API currently contains cryptographic primitives only: password hashing/verification and opaque session-token generation. They are **not yet wired into registration/login routes, persistent session issuance/revocation, or authenticated request handling**. Role-based authorization and tenant-scoped database queries are also not implemented. The SQL migration is exercised in disposable PostgreSQL CI; its append-only audit trigger is tested there. Automated backups, restore drills, production monitoring, and incident response remain deployment tasks. Do not connect this lab to real customer data or deploy it as a production application.

The default CORS origin is local development only. Set production origins explicitly when a reviewed deployment is prepared. Do not put credentials, API keys, or production secrets in source control.
