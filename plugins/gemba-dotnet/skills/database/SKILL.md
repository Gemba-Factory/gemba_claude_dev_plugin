---
name: database
description: Gemba Factory conventions for EF Core with PostgreSQL - schema naming, migrations, global query filters, soft delete, indexes, concurrency and query performance. Load before creating or changing entities, entity configurations, the DbContext, migrations, or data-access queries.
---

# Database (PostgreSQL + EF Core)

The project's `CLAUDE.md` names the DbContext, the Infrastructure and startup projects, and any
startup assertions. Use those names in the commands below.

## Provider and types
- `Npgsql.EntityFrameworkCore.PostgreSQL`.
- Timestamps are UTC and map to `timestamptz`. A `DateTime` with `Kind=Unspecified` throws at
  execution on PostgreSQL, and the InMemory provider will not tell you.
- `Guid` primary keys.

## Schema
- PascalCase plural table names, PascalCase columns, `{Entity}Id` foreign keys.
- Multi-tenant projects: composite indexes lead with `TenantId`.
- Unique indexes on soft-deleted entities are filtered on `IsDeleted = false`.

## Migrations
- Generate with the CLI, never by hand:
  `dotnet ef migrations add {PascalCaseName} --project {Infrastructure project} --startup-project {API project}`
- Review the generated migration before committing: check for unintended drops and renames.
- A migration that introduces a gate (a table or column whose missing value means "off")
  backfills in the same migration.
- Never back-fill historic rows silently when NULL or 0 has a documented meaning.
- A migration must be safe to run while the previous version of the application is still serving.

## Query filters
- Global query filters (tenant, composed with soft delete) are defined in **one place**, the
  DbContext's `OnModelCreating`. An entity configuration must never call `HasQueryFilter`: it
  replaces the existing filter and removes tenant isolation for that entity.
- `.IgnoreQueryFilters()` only in control-plane code gated by a platform policy, with a comment
  saying why; restate the tenant predicate explicitly when reading across the filter.
- Raw SQL goes through `FromSqlInterpolated`, never string-built `FromSqlRaw`, and must restate
  the tenant predicate.

## Deletion and audit
- Business data is soft-deleted (`IsDeleted`), never hard-deleted.
- Audit log rows are never updated or deleted.

## Concurrency
Entities with concurrent writers use optimistic concurrency (`UseXminAsConcurrencyToken()` on
PostgreSQL), and the conflict is surfaced as a 409 with a stable error code.

## Performance
- `.AsNoTracking()` on reads; `Select` projections for summaries; pagination everywhere.
- `ExecuteUpdateAsync` / `ExecuteDeleteAsync` for bulk writes, remembering that they bypass
  SaveChanges interceptors, including audit logging.
- Cache per-tenant data read on every request in the distributed cache, with explicit
  invalidation on write. Cache raw rows, not derived values that depend on the current date.

## Testing
Behaviour that the InMemory provider cannot prove needs a test against real PostgreSQL or at
least a `ToQueryString()` check: `GroupBy` translation, `ExecuteUpdate`, filtered unique indexes,
`numeric` scale, timestamp kinds.
