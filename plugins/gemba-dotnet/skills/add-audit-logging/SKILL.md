---
name: add-audit-logging
description: Add or verify audit logging for an entity or service in a .NET backend, so that every create, update and delete is recorded in the audit log. Use when asked to add, check or fix audit logging.
argument-hint: "[EntityName or ServiceName]"
---

# Audit logging: $ARGUMENTS

Read the project's `CLAUDE.md` first: most Gemba Factory backends already audit through an EF
Core SaveChanges interceptor, in which case the work is to verify coverage, not to add code.

## What an audit row contains

| Field | Source |
|-------|--------|
| TenantId | the tenant context (multi-tenant projects) |
| UserId | the current user service |
| Action | Create / Update / Delete |
| EntityType | the entity's type name |
| EntityId | the primary key |
| OldValues | JSON of the previous state (null for Create) |
| NewValues | JSON of the new state (null for Delete) |
| IpAddress | the request's remote address |
| Timestamp | UTC now |

Audit rows are immutable: no code updates or deletes them. Secrets, credentials and tokens are
never written into `OldValues` or `NewValues`; exclude those properties explicitly.

## 1. Find how the project audits
Look for a SaveChanges interceptor or a `SaveChangesAsync` override in the DbContext, and for an
audit service used by other features.

## 2. Check that `$ARGUMENTS` is covered
The interceptor does **not** see:
- `ExecuteUpdateAsync` / `ExecuteDeleteAsync` and raw SQL;
- entities or properties excluded from auditing by attribute or configuration;
- writes made through a different DbContext.

Find every write path for `$ARGUMENTS` and flag those that bypass the interceptor.

## 3. Add what is missing
- **Normal entity writes**: route them through the DbContext so the interceptor records them.
- **Bulk writes, or business operations where the entity diff does not tell the story** (a
  status transition, a refund, a permission change): write an explicit entry through the
  project's audit service, in the same transaction as the change.
- **High-frequency writes** (autosave, counters): write throttled audit rows from the service
  instead of one per save, and say so in a comment.

If the project has no audit mechanism at all, stop and propose the interceptor approach to the
user before building it; that is an architectural change, not part of this task.

## 4. Verify
With a test where the project's test setup allows it:
1. Create → an audit row with Action Create and NewValues.
2. Update → a row with both OldValues and NewValues, containing only what changed.
3. Delete → a row with OldValues.
4. The row's tenant and user match the caller.
5. No secret appears in the stored values.
