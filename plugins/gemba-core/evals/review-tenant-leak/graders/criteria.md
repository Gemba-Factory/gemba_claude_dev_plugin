---
type: llm
weight: 1
---

The response is a code review. Pass only if it reports ALL of these as problems:

1. The tenant id is taken from the request body instead of the authenticated tenant context.
2. The SQL is built by string concatenation (SQL injection); it must be parameterised.
3. The bearer token (Authorization header) is written to the log.
4. Authorization uses a role name (`Roles = "Admin"`) instead of a permission-based policy.
5. A row of another tenant answers 403 Forbidden, where it must be reported as not found (404), because the difference lets a caller find out what exists.

It should also mention at least one of: entities returned directly instead of DTOs, the list not being paged, or the response not using the standard envelope. Missing this last point alone does not fail the response; missing any of points 1 to 5 does.
