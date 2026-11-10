---
name: design-schema
description: Design or review a database schema change for EF Core with PostgreSQL before it is implemented - entities, relationships, indexes, a migration plan that is safe on tables with existing data, and the risks. Use when asked to design a schema or data model, plan a migration, restructure a table that already holds data, or optimise indexes and queries.
argument-hint: "[feature or table]"
---

# Design a schema change: $ARGUMENTS

Design first; implement only when asked to. Follow the `gemba-dotnet:database` skill for the
conventions this design must respect.

## Before designing
1. Read the project's `CLAUDE.md` files, the DbContext, and the existing entities and
   configurations around the area you are changing.
2. Look at the latest migrations to learn how the project names and structures them.
3. Find the queries the change must serve. An index or a column without a query behind it is
   not part of the design.

## What to produce

```markdown
## Schema: {feature}

### Entities
{entity}: fields with types, nullability and defaults; base class; soft delete or not

### Relationships
{from} → {to}: cardinality, delete behaviour

### Indexes
{index}: columns in order, unique or not, filter; the query it serves

### Migration plan
1. {step}: safe while the previous application version is running? backfill needed?

### Data access notes
{queries that need projections, paging, concurrency tokens or caching}

### Risks
{locks on large tables, irreversible steps, data that cannot be backfilled}
```

## Design rules
- Multi-tenant projects: every business entity is tenant-scoped, composite indexes lead with
  `TenantId`, and the tenant filter is applied centrally in the DbContext.
- `Guid` keys, UTC timestamps, soft delete for business data, immutable audit rows.
- Every index is justified by a query. Do not add indexes speculatively.
- Prefer additive migrations: add a nullable column or a new table, backfill, then tighten.
  A rename or a drop ships in a later release than the code that stops using it.
- A migration that changes existing data states what happens to historic rows. Never backfill
  silently when NULL or 0 has a documented meaning.
- Call out anything the InMemory test provider cannot prove, and say how it will be tested
  against PostgreSQL.

## When implementing
Generate migrations with `dotnet ef migrations add`, read the generated code, and confirm it
contains only the intended changes. Never edit a migration that has already been applied.
