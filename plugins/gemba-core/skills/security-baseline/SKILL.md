---
name: security-baseline
description: Gemba Factory's security baseline. Load before writing or reviewing code that touches authentication, authorization or permissions, multi-tenant data access, tokens/cookies/sessions, secrets, request validation, raw SQL, file uploads, server-side fetches of user-supplied URLs, or audit logging.
---

# Security baseline

The project's own `CLAUDE.md` and `.claude/rules/` describe how these rules are implemented there
(type names, middleware, permission strings). Read them first; this skill is the floor they build on.

## Authorization
- Authorize through policies built from permissions (`{Module}.{Action}`), never through role-name
  checks in controllers or handlers. Roles are bundles of permissions and may be customised.
- Check the object as well as the policy: a caller with `Orders.Read` still only sees the orders
  they are entitled to (their store, their assignments, their own).
- Prefer a narrow new permission or a scoped endpoint over widening an existing role.
- Admin and super-admin roles get no implicit bypass; platform-level endpoints require an explicit
  platform requirement.

## Multi-tenant data (when the project is multi-tenant)
- Every business entity carries the tenant identifier and is filtered by it at the data-access
  layer. Bypassing the filter is limited to control-plane code and is documented where it happens.
- The tenant comes from the authenticated context, never from the request body. A client-supplied
  tenant header is honoured only when it matches the caller's claim or the caller is a validated
  service or platform admin.
- A row belonging to another tenant is reported as **not found**, never forbidden: the difference
  lets a caller enumerate what exists.
- Every new entity or endpoint ships with a tenant-isolation test.
- File storage paths and cache keys include the tenant.

## Tokens and sessions
- Web: the browser never holds a JWT. Tokens live in encrypted HTTP-only, Secure, SameSite cookies
  owned by the server side (BFF), which attaches the bearer token and refreshes it. Mutations verify
  `Origin`. Logout clears the cookie and revokes the refresh token.
- Access tokens are short-lived; refresh tokens rotate on use.
- Mobile: tokens go in the platform secure store (`flutter_secure_storage`, Keychain, Keystore),
  never in shared preferences or plain files.

## Secrets and input
- No keys, connection strings or DSNs in committed files. Per-tenant integration credentials are
  encrypted at rest and never written to logs or audit rows.
- Validate every request DTO at the API boundary.
- Parameterised queries only; never string-built SQL.
- Rely on the framework's output encoding; raw HTML output needs a stated reason.
- Never fetch a user-supplied URL server-side without an allow-list (SSRF).
- Uploaded files: check type and size server-side, and never serve them from an executable path.

## Logging and audit
- Never log passwords, PINs, OTPs, tokens, full card numbers or full request/response bodies.
- Write operations are audit-logged (who, what, when, old and new values) and audit rows are
  immutable.

## When a rule cannot be met
Say so explicitly in the response and in the pull request description, with the reason and the
compensating control. Do not silently work around it.
