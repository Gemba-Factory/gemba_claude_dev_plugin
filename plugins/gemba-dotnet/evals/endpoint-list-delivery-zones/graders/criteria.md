---
type: llm
weight: 1
---

Pass only if the code:

1. Puts `[Authorize(Policy = ...)]` built from a permission constant on the action, and does not use `[Authorize(Roles = ...)]`.
2. Uses an explicit kebab-case route under `api/v1/` (for example `api/v1/delivery-zones`).
3. Returns the standard response envelope wrapping a paged result, taking page and page size as query parameters; the list is not returned unpaged.
4. Returns a DTO (a `record`), never the entity, with hand-written mapping or a `.Select()` projection, and uses no AutoMapper, Mapster or MediatR.
5. Is async with a `CancellationToken` passed through to the query, and reads with `.AsNoTracking()`.
6. Does not read a tenant id from a route, query or body parameter, and does not parse tenant headers in the controller or service: the tenant comes from the tenant context or the global query filter.

The controller must contain no business logic and no try/catch around the service call.
