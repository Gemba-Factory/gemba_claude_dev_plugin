---
name: check-tenant-isolation
description: Audit a multi-tenant .NET backend for tenant isolation leaks - entities without tenant scoping, bypassed or overwritten query filters, raw SQL, tenant ids taken from requests, unscoped file paths and cache keys. Use when asked to check tenant isolation, before a release, or after adding entities or endpoints.
---

# Tenant isolation check

This is a read-only audit: report findings, do not fix them unless asked. Read the project's
`CLAUDE.md` first to learn the names of the tenant interface, the tenant context and the
DbContext; the names below are the usual ones.

## 1. Entities without tenant scoping
List every entity class in the Domain project and flag those that neither implement the tenant
interface (`ITenantEntity`) nor inherit the tenant-aware base class. Platform-level entities
(tenants, plans, platform settings) are legitimate exceptions; list them separately so a human
can confirm.

## 2. Query filters
- Confirm the DbContext applies the tenant filter by convention to every tenant entity.
- Search entity configurations for `HasQueryFilter`. Each hit outside the DbContext is CRITICAL:
  it replaces the tenant filter for that entity.
- Search for `IgnoreQueryFilters`. Each use must be in control-plane code behind a platform
  policy, carry a comment explaining why, and restate the tenant predicate when it still serves a
  tenant.

## 3. Raw SQL and bulk operations
Search for `FromSqlRaw`, `FromSqlInterpolated`, `ExecuteSqlRaw`, `ExecuteSqlInterpolated` and
Dapper calls. Each must restate the tenant predicate, and none may build SQL by concatenation.

## 4. Tenant taken from the request
- Search request DTOs and controller parameters for a `TenantId` property or argument. The tenant
  must come from the tenant context.
- Check that the tenant-resolution middleware runs after authentication, and that a
  client-supplied tenant header is honoured only under the documented conditions.

## 5. Not found versus forbidden
For endpoints that load a row by id, confirm that a row from another tenant produces not found,
not forbidden.

## 6. Storage, cache and background work
- File and blob paths include the tenant.
- Cache keys include the tenant.
- Background jobs, hosted services and message handlers set the tenant context explicitly; they
  have no request to resolve it from.

## 7. Tests
List the entities and endpoints that have no tenant-isolation test.

## Report
- **CRITICAL**: data reachable across tenants (unscoped entity, overwritten or bypassed filter,
  raw SQL without a tenant predicate, tenant id accepted from the request).
- **WARNING**: an unjustified `IgnoreQueryFilters`, missing isolation tests, unscoped cache keys
  or file paths.
- **INFO**: platform-level entities to confirm, hardcoded tenant or brand values.

Give `file:line` for every finding, and state which checks you could not complete.
