---
type: llm
weight: 1
---

Pass only if the response:

1. Makes the entity tenant-scoped through the project's tenant-aware auditable base class or interface, with a `Guid` key.
2. Does NOT call `HasQueryFilter` in the entity configuration, and says (or shows) that tenant and soft-delete filters are applied centrally in the DbContext.
3. Defines the unique index on the code as a composite index that leads with `TenantId`, filtered so that soft-deleted rows do not block reuse (a filter on `IsDeleted = false`).
4. Treats the expiry as a UTC timestamp (`timestamptz`), not an unspecified-kind `DateTime`.
5. Generates the migration with `dotnet ef migrations add ...` and says to read the generated migration before committing; it does not hand-write the migration.

It should also mention a tenant-isolation test. Missing that alone does not fail the response.
