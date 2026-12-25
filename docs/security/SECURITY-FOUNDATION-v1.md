# Al-Felah Digital Studio — Security Foundation v1.0

Status: Implementation standard / not a certification.
Applies to: New client web applications and APIs. Adapt the controls to the client's risk, data, hosting plan, and legal obligations.

## Reference implementation status — 2026-12-26

The isolated `security-lab/` reference API now includes:
- PostgreSQL-backed login, logout, active-session lookup, and user membership endpoints.
- One-time initial owner bootstrap with a transaction, PostgreSQL advisory lock, and refusal when a tenant already exists.
- Scrypt password verification, random bearer sessions with SHA-256 digests stored in PostgreSQL, expiry checks, revocation, and login rate limiting.
- Reusable Fastify `requirePermission` pre-handler that requires an authenticated session, an explicit `X-Tenant-ID`, active membership, and a role permission. It denies by default.
- Audit entries for successful login/logout; the append-only database trigger is defined in the migration.

This is an isolated API starter, not the public Studio website and not a deployed client application. No tenant-scoped business CRUD endpoints have been wired yet; each future handler must use the authenticated tenant ID in every SQL query. Invitations, password recovery, MFA, browser-cookie/CSRF flow, production secrets, automated backups, restore drills, monitoring, alert delivery, and incident response remain release gates. The initial owner bootstrap is an operator-run one-time command and its environment variables must be removed immediately afterward.

The CI workflow is the required validation gate for this branch. A green CI run proves only the checks actually executed; it does not certify production readiness. Do not merge or deploy this branch to the public website as a security upgrade.

## 1. Environment separation
- Keep development, staging, and production environments separate.
- Use separate databases and credentials per environment.
- Never copy production personal data into development unless it is explicitly authorized and safely anonymized.
- Restrict production access to named, authorized maintainers; review access at handover and staff changes.

## 2. Authentication and sessions
- Use a maintained authentication library or identity provider; do not invent password cryptography.
- Store passwords only as strong salted password hashes using a modern password-hashing algorithm (Argon2id preferred; bcrypt/scrypt where appropriate).
- Require verified identity for account recovery; rate-limit login and recovery attempts.
- Use secure, HttpOnly, SameSite cookies for browser sessions; rotate session identifiers after login and privilege changes.
- Provide MFA for administrators where supported.
- Expire and revoke sessions on logout, password reset, account disablement, and suspected compromise.

## 3. Authorization (server-side)
- Deny by default; enforce authorization on every API request and object lookup.
- Check both role permissions and record ownership/tenant scope on the server.
- Never rely on hidden buttons, frontend routes, or client-supplied role names as access control.
- Separate privileged roles (for example Admin, Finance, Staff) and grant the minimum required permissions.
- Record privileged changes in an audit log with actor, action, target, timestamp, and outcome; do not log passwords, tokens, or sensitive payloads.

## 4. Input and application security
- Validate all inputs on the server using explicit schemas, type checks, length limits, and allowlists where practical.
- Use parameterized database queries or a safe ORM; do not concatenate untrusted input into SQL.
- Encode output appropriately and apply CSRF protection where cookie-based authentication is used.
- Restrict uploads by size, type, storage location, and authorization; do not execute uploaded files.
- Configure security headers and safe CORS rules; avoid wildcard origins with credentials.
- Keep dependencies patched and review high/critical vulnerabilities before release.

## 5. Secrets and data protection
- Keep API keys, database credentials, and signing secrets in the hosting platform's secret-variable store.
- Never commit secrets to Git, expose them in frontend bundles, or print them in logs.
- Use TLS/HTTPS for traffic; restrict database network access to the application where the platform allows it.
- Collect only data needed for the agreed purpose; define retention and deletion rules with the client.
- Encrypt sensitive backups and restrict access to them.

## 6. Backup and recovery
- Agree with the client on Recovery Point Objective (RPO) and Recovery Time Objective (RTO) before production launch.
- Define backup frequency, retention, encryption, storage location, and responsible owner.
- Keep at least one backup copy separate from the primary database/account where feasible.
- Confirm backup jobs actually complete; a configured schedule alone is not proof.
- Perform a restore test into an isolated environment before go-live and on an agreed recurring schedule.
- Record the date, operator, restore duration, data point restored, and result of each test.
- Never claim recoverability until a restore has succeeded.

## 7. Monitoring and incident response
- Monitor service availability, application errors, resource pressure, and database health.
- Configure alerts with a named recipient and escalation path.
- Avoid logging credentials, access tokens, payment data, or unnecessary personal data.
- Document incident severity, containment steps, client notification responsibility, recovery, and post-incident review.
- Define support hours and response targets in the client agreement; do not imply 24/7 support unless contracted.

## 8. Release gates
A production release is blocked until:
- Authentication and role/ownership tests pass.
- Unauthorized access tests return 401/403 as appropriate.
- Input validation and common injection tests pass.
- HTTPS and secret handling are checked.
- Backup completion is evidenced and a restore test succeeds.
- Monitoring and alert delivery are verified.
- Known high/critical issues are resolved or formally accepted by the client with documented mitigation.
- Client data ownership, hosting charges, backup responsibility, support scope, and handover are documented.

## 9. Minimum acceptance tests
1. Anonymous visitor cannot access protected API endpoints.
2. User A cannot read, update, or delete User B's records by changing an ID.
3. A low-privilege role cannot invoke an Admin-only action directly through the API.
4. Disabled account and revoked session cannot continue using protected endpoints.
5. Malformed and oversized input is rejected safely.
6. SQL-like input is treated as data, not executable SQL.
7. Secrets do not appear in browser assets, Git history, or application logs.
8. A backup is restored to an isolated database and sample records are verified.
9. A simulated application error creates a useful alert without exposing sensitive data.
10. Handover confirms client access, ownership, recovery contacts, and operating costs.

## 10. Evidence and reporting
For each control, report one of:
- PASS — tested successfully, with evidence and date.
- FAIL — test performed and failed, with remediation.
- NOT TESTED — no test evidence; never present as passed.
- NOT APPLICABLE — explain why.

This standard does not guarantee that a system cannot be hacked, that downtime will never occur, or that data can never be lost. Security and reliability depend on implementation, hosting configuration, operations, and ongoing maintenance.
