---
name: api-design
description: Gemba Factory REST API contract conventions - response envelope, error codes, pagination, routes, tenant resolution and enum serialisation. Load before designing, adding or changing API endpoints, controllers or DTOs, and before writing or changing a web or mobile client, its models or its types against a Gemba Factory API. This is the one definition of the wire contract for every stack.
---

# API design

Check the project's `CLAUDE.md` for its exact envelope and paging types before using the names
below.

## Envelope
Every response uses one envelope:

```json
{ "data": {}, "meta": { "traceId": "...", "timestampUtc": "..." }, "error": null }
{ "data": null, "meta": { "traceId": "...", "timestampUtc": "..." }, "error": { "code": "VALIDATION_ERROR", "message": "...", "details": { "field": ["..."] } } }
```

Error `code`s are stable SCREAMING_SNAKE strings that clients switch on. Never change the meaning
of an existing code.

## Pagination
- Every list endpoint is paged.
- Response: `items, page, pageSize, totalCount, totalPages, hasNext, hasPrevious` (camelCase).
- Request: `page`, `pageSize` (default 20, maximum 100), optional `search`.

## Routes
- `/api/v1/{kebab-case-plural}` with an explicit route string.
- Actions are sub-resources: `/api/v1/orders/{id}/assign`.
- Query parameters are camelCase.
- A caller-scoped read gets its own route (`/orders/my/{id}`) rather than reusing a staff route
  with a caller check added.

## Status codes
200 with the envelope for reads and updates, 201 for creation, 204 with no body for deletes,
400 validation, 401 unauthenticated, 403 forbidden, 404 not found (including "exists but is not
yours"), 409 conflict.

## Tenant resolution (multi-tenant projects)
- The tenant comes from the authenticated token's tenant claim.
- A client-supplied tenant header is trusted only when it matches the claim, for validated
  service-to-service calls, for platform admins, or for anonymous requests.
- Anonymous endpoints that resolve a tenant from the host must make a miss, a reserved name and a
  suspended tenant indistinguishable to the caller.
- Endpoints never accept a tenant id in the request body.

## Enums on the wire
Enums serialise as their **member names** as declared on the backend (`"Cash"`, `"Delivery"`),
never numbers and never SCREAMING_SNAKE. Every client binds by name.

## Compatibility
Adding a field is safe. Removing or renaming a field, changing a type, or changing an error
code's meaning breaks deployed clients (mobile apps cannot be updated at once): add the new shape
alongside the old one and say so in the pull request.
