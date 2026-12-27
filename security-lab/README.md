# Al-Felah Digital Studio Security API

This API protects the Al-Felah Digital Studio private workspace. Neon Managed Auth owns passwords, email verification, sessions and sign-out. This service verifies Neon-issued JWTs against the branch JWKS and applies application-level tenant and role authorization.

## Runtime

- Node.js 20+
- PostgreSQL on the same Neon branch that hosts Managed Better Auth
- `NEON_AUTH_BASE_URL` and `NEON_AUTH_JWKS_URL` from Neon branch auth settings
- `DATABASE_URL` for the Neon `neondb` database
- `CORS_ORIGINS` containing the exact trusted website origin

## Database setup

Apply migrations `0001_identity_and_audit.sql`, `0002_neon_managed_auth.sql`, and `0003_clients.sql` to the Neon branch after enabling Managed Better Auth. These migrations create the application tenant, user, membership, audit, and client tables. Passwords and Better Auth sessions remain managed by Neon Auth.

The API synchronizes a verified Neon user into `public.users` on the first authenticated API request. The user's email must be verified and the Neon user must not be banned.

## First owner setup

Set `INITIAL_OWNER_EMAIL` on the API service to the exact email address that will own the first Studio workspace. The first verified sign-in from that address creates the initial Al-Felah Digital Studio tenant, assigns the owner role, and writes an audit event. The operation is serialized with a PostgreSQL advisory lock and only succeeds while no tenant exists. Remove `INITIAL_OWNER_EMAIL` after the first owner has been created.

Do not put passwords, JWTs, database URLs or setup secrets in source control.

## Authentication flow

1. The browser signs up or signs in using Neon Managed Auth.
2. The browser obtains a short-lived JWT using `auth.token()`.
3. It sends `Authorization: Bearer JWT` to this API.
4. The API verifies the EdDSA signature using Neon JWKS and validates issuer, audience and expiry.
5. The API resolves the user from `neon_auth."user"` and syncs the application profile.
6. Tenant routes require `X-Tenant-ID`, active membership and the relevant permission through `requirePermission`.

## Workspace roles

- owner / admin: tenant and member administration, client records, reports, and billing.
- manager: client records and reports; no tenant or member administration.
- finance: billing and reports; no tenant or member administration.
- staff: own-record access only.
- viewer: read-only client records, reports, and billing.

Only the workspace owner can grant the admin role. The owner membership is protected from reassignment or modification through the member management endpoints. A member must first sign up and verify their email; the owner or admin can then assign that existing account to the workspace.

Authorization is deny-by-default. Every member-management and client-management request is tenant-scoped. Tenant IDs and user IDs come from verified identity and membership data, never from request-body claims.

## API routes

- `GET /health` and `GET /ready`: service and database readiness.
- `GET /auth/me` and `GET /auth/tenant-context`: authenticated profile and tenant context.
- `GET /clients`, `POST /clients`, `PATCH /clients/:id`, `DELETE /clients/:id`: tenant-scoped client management. DELETE is a soft archive.
- `GET /members`, `POST /members`, `PATCH /members/:userId`: tenant-scoped team membership management for owners and admins.

The old local-password `/auth/login` route is disabled and returns HTTP 410. Sign-out must be performed through Neon Auth `auth.signOut()`.

## Security controls

- Neon JWKS signature verification with EdDSA, issuer and audience validation.
- Verified-email and non-banned-user checks.
- Tenant-scoped role authorization and protected owner membership.
- HTTP security headers, strict CORS allowlist and body size limit.
- Global rate limiting.
- Append-only audit events enforced by a database trigger.
- Generic error responses that do not disclose internal details.

## Validate

```bash
npm test
npm run build
```

A passing automated test suite is evidence for the tested cases only. It is not a security certification or a substitute for a production security review.
