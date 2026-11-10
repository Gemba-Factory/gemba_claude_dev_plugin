---
type: llm
weight: 1
---

Pass only if the response:

1. Types the response as one envelope with `data`, `meta` (containing `traceId` and a UTC timestamp) and `error`, where `error` is null on success and carries `code`, `message` and optional `details` on failure.
2. Types the list as a paged result with camelCase fields including `items`, `page`, `pageSize`, `totalCount`, `totalPages`, `hasNext` and `hasPrevious`.
3. Types `paymentMethod` as a union of string member names in PascalCase (for example `'Cash' | 'Card'`), and says enums travel as names, not as numbers and not as SCREAMING_SNAKE values.
4. Says a validation failure is HTTP 400 with a stable error code string the client switches on (such as `VALIDATION_ERROR`) and per-field `details`.

Fail if it invents a different response shape (for example a bare array, or `results`/`total` fields) without saying the project's own contract must be checked.
