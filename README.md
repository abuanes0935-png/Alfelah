# Al-Felah Digital Studio

Al-Felah Digital Studio builds websites, web and mobile applications, AI-assisted automation, and business management systems for organizations across industries.

## Public website and demo

- Public website: `index.html`
- Interactive business demo: `business-demo.html`
- Authentication page: `auth.html`
- Private Studio dashboard: `studio.html`
- Static website container: `Dockerfile`

The public website supports English, Amharic, and Arabic. Arabic uses right-to-left layout.

The interactive business demo uses sample data only. It is not connected to production customer records, a payment gateway, or a live multi-tenant database.

## Private Studio workspace

The private workspace uses Neon Managed Auth for sign-up, email verification, sign-in, and sign-out. The Studio Security API verifies Neon-issued JWTs and enforces tenant membership and role permissions before accessing private records.

Current workspace capabilities:

- Client records: list, add, edit, search, and archive.
- Team access: owners and admins can assign existing verified accounts to a workspace and manage their roles and membership status.
- Roles: owner, admin, manager, staff, finance, and viewer.
- Tenant-scoped data access and append-only audit events.

A person must first create and verify their Al-Felah account before the workspace owner or admin can assign that account to the workspace. The owner role is protected and cannot be assigned or changed through the team management screen.

## Security API

`security-lab/` contains the Fastify and PostgreSQL API deployed separately from the static website. It provides:

- Neon Managed Auth JWT verification and user synchronization.
- Tenant membership and role authorization.
- Client record endpoints.
- Workspace member management endpoints.
- Health and database readiness checks.
- Audit events for client and membership changes.

See [Security Lab setup and API documentation](security-lab/README.md), [Security Foundation standard](docs/security/SECURITY-FOUNDATION-v1.md), and [Client Security & Reliability Assessment template](docs/security/CLIENT-SECURITY-RELIABILITY-ASSESSMENT.md).

## Local website preview

Build and run the static website with Docker:

```bash
docker build -t al-felah-studio .
docker run --rm -p 8080:80 al-felah-studio
```

Open `http://localhost:8080`.

## Validation

GitHub Actions runs the security-lab dependency audit, automated tests, TypeScript build, and PostgreSQL migration checks for pull requests and pushes to the main or studio-website-launch branches when relevant files change.

A passing CI run proves only the checks executed by that workflow. It is not a security certification or a substitute for a production security review.
