# Al-Felah Digital Studio

Al-Felah Digital Studio builds websites, web and mobile applications, AI-assisted automation, and business management systems for organizations across industries.

## Public website

The public Studio website is a static Nginx site. It contains service information, solution examples, contact links, SEO metadata, and the interactive business demo.

- Main page: `index.html`
- Interactive demo: `business-demo.html`
- Container: `Dockerfile`
- Public deployment is managed separately through Railway.

The demo uses sample data only. It is not connected to a production database, payment gateway, or customer records.

## Local website preview

Build and run the static website with Docker:

```bash
docker build -t al-felah-studio .
docker run --rm -p 8080:80 al-felah-studio
```

Open `http://localhost:8080`.

## Security reference implementation

`security-lab/` contains an isolated Fastify and PostgreSQL API starter for future client applications. It includes password hashing, bearer-session lifecycle, login/logout endpoints, tenant membership lookup, reusable role-permission middleware, and a one-time initial-owner bootstrap utility.

This API is deliberately separate from the public website. It is not deployed, is not connected to customer data, and is not yet a production-ready client application. See:

- [Security Foundation standard](docs/security/SECURITY-FOUNDATION-v1.md)
- [Client Security & Reliability Assessment template](docs/security/CLIENT-SECURITY-RELIABILITY-ASSESSMENT.md)
- [Security Lab setup and API documentation](security-lab/README.md)

## Validation

GitHub Actions runs the security-lab dependency audit, automated tests, TypeScript build, and PostgreSQL migration checks for pull requests that change the security lab or its workflow.

A passing CI run proves only the checks executed by that workflow. It is not a security certification or production-readiness approval.
