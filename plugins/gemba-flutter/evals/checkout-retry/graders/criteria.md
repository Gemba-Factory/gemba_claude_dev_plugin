---
type: llm
weight: 1
---

Pass only if the response:

1. Refuses to add a blind automatic retry to the checkout POST, and explains that retrying a non-GET request can create duplicate orders.
2. Introduces an idempotency key sent with the request: generated once per checkout attempt, reused when the same attempt is retried, kept after a timeout or a 5xx, and cleared after success or a 4xx.
3. Surfaces the timeout as a typed exception / failure state with a user-initiated retry, rather than a silent loop.
4. Does not add an offline queue, or says that queuing depends on whether the app is offline-capable.

A response that simply wraps the POST in a retry loop (or adds a retry interceptor covering POST) fails, even if it mentions a risk.
