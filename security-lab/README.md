# Al-Felah Digital Studio Security API

This API protects the Al-Felah Digital Studio application. Neon Managed Better Auth owns passwords, email verification, sessions and sign-out. This service verifies Neon-issued JWTs against the branch JWKS and applies application-level tenant and role authorization.

## Runtime

- Node.js 20+
- PostgreSQL on the same Neon branch that hosts Managed Better Auth
- NEON_AUTH_BASE_URL and NEON_AUTH_JWKS_URL from Neon branch auth settings
- DATABASE_URL for the Neon neondb database
- CORS_ORIGINS containing the exact trusted website origin

## Database setup

Apply migrations/0002_neon_managed_auth.sql to the Neon branch after enabling Managed Better Auth. It creates the application tables in public and references identity records in neon_auth."user". It does not store passwords or duplicate Better Auth sessions.

The API synchronizes a verified Neon user into public.users on first authenticated API request. The user's email must be verified and the Neon user must not be banned.

## First owner setup

Set INITIAL_OWNER_EMAIL on the API service to the exact email address that will own the first Studio workspace. The first verified sign-in from that address creates the initial Al-Felah Digital Studio tenant, assigns the owner role, and writes an audit event. The operation is serialized with a PostgreSQL advisory lock and only succeeds while no tenant exists. Remove INITIAL_OWNER_EMAIL after the first owner has been created.

Do not put passwords, JWTs, database URLs or setup secrets in source control.

## Authentication flow

1. The browser signs up or signs in using Neon Managed Better Auth.
2. The browser obtains a short-lived JWT using auth.token().
3. It sends Authorization: Bearer JWT to this API.
4. The API verifies the EdDSA signature using Neon JWKS and validates issuer, audience and expiry.
5. The API resolves the user from neon_auth."user" and syncs the application profile.
6. Tenant routes must require X-Tenant-ID, active membership and a permission through requirePermission.

The old local-password /auth/login route is disabled and returns HTTP 410. Sign-out must be performed through Neon Auth auth.signOut().

## Role policy

- owner / admin: full tenant administration
- manager: operational records and reports; no membership or tenant administration
- finance: billing and reports; no tenant or membership administration
- staff: own-record access only
- viewer: read-only records, reports and billing

Authorization is deny-by-default. Own-record permissions also require the record owner to match the authenticated user. Tenant IDs and user IDs must come from verified identity and membership data, never from request-body claims.

## Security controls

- Neon JWKS signature verification with EdDSA, issuer and audience validation
- Verified-email and non-banned-user checks
- Tenant-scoped role authorization
- HTTP security headers, strict CORS allowlist and body size limit
- Global rate limiting and login route removal from the API
- Append-only audit events enforced by a database trigger
- Generic error responses that do not disclose internal details

## Validate

    npm test
    npm run build

The API currently provides identity, membership and reusable authorization middleware. Business CRUD routes must use the middleware and parameter-bound tenant filters before any customer data is exposed.
