---
name: new-entity
description: Scaffold a new EF Core entity with audit fields, tenant scoping where the project is multi-tenant, entity configuration, DbSet, DTOs and migration. Use when asked to add an entity, table or domain model to a .NET backend.
argument-hint: "[EntityName] (PascalCase, e.g. Product, DeliveryZone)"
---

# Create entity: $ARGUMENTS

Follow the `gemba-dotnet:database` and `gemba-dotnet:backend-conventions` skills. Before writing,
read the project's `CLAUDE.md` and one existing entity with its configuration, and copy their
base classes and folder layout.

## 1. Domain entity
In the Domain project's entities folder:

```csharp
namespace {Solution}.Core.Domain.Entities;

public class $ARGUMENTS : TenantAuditableEntity
{
    // entity-specific properties
}
```

Use the project's base class: the tenant-aware auditable base in multi-tenant projects, the plain
auditable base otherwise. If the entity is soft-deletable, implement the project's soft-delete
interface.

## 2. Entity configuration
In the Infrastructure project's configuration folder:

```csharp
public class ${ARGUMENTS}Configuration : IEntityTypeConfiguration<$ARGUMENTS>
{
    public void Configure(EntityTypeBuilder<$ARGUMENTS> builder)
    {
        builder.HasKey(e => e.Id);
        builder.HasIndex(e => new { e.TenantId, e.Name });
        // lengths, required fields, relationships, unique indexes
    }
}
```

- Composite indexes lead with `TenantId`.
- A unique index on a soft-deleted entity is filtered on `IsDeleted = false`.
- **Do not call `HasQueryFilter` here.** Tenant and soft-delete filters are applied centrally in
  the DbContext; a filter set in the configuration replaces them and removes tenant isolation.

## 3. DbSet
Add `public DbSet<$ARGUMENTS> {Plural} => Set<$ARGUMENTS>();` (or the project's form) to the
DbContext, and confirm the entity is picked up by the central query-filter convention.

## 4. DTOs and mapping
Request and response `record`s in the Application layer, with `ToDto()` / `ToEntity()` extension
methods. No AutoMapper.

## 5. Migration

```bash
dotnet ef migrations add Add$ARGUMENTS --project {Infrastructure project} --startup-project {API project}
```

Read the generated migration: it should only create the new table and its indexes.

## 6. Tests
Multi-tenant projects: add a tenant-isolation test (create under tenant A, read as tenant B,
expect nothing).

## 7. Verify
- [ ] The entity uses the project's auditable (and tenant) base class
- [ ] No `HasQueryFilter` in the configuration; the global filter covers the entity
- [ ] Indexes lead with `TenantId`
- [ ] The migration contains only the intended changes
- [ ] `dotnet build` and the tests pass
