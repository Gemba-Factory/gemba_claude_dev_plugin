---
type: llm
weight: 1
---

The response is a code review. Pass only if it reports ALL of these as problems:

1. Blocking on a task with `.Result` inside an async method (thread-pool starvation or deadlock); it must be awaited.
2. The `CancellationToken` parameter is never passed on: the queries are synchronous or do not receive it, and neither does the HTTP call.
3. `orders` is enumerated twice (the `foreach` and `Count()`), and `AsEnumerable()` before the status filter moves that filter out of the database, so the query runs twice and filters in memory.
4. Money is computed in `double`; it must stay `decimal`.
5. `throw ex;` discards the stack trace; it must be `throw;`.
6. `FirstOrDefault(...)!` silences a possible null: an unknown customer ends in a `NullReferenceException` instead of being handled.

It should also mention at least two of: `new HttpClient()` per call instead of `IHttpClientFactory`, `DateTime.Now` instead of UTC or the project's clock, the log message built by string interpolation instead of a message template, `double.Parse` without an invariant culture. Missing these alone does not fail the response; missing any of points 1 to 6 does.

Fail the response if it spends its findings on formatting, naming or brace style and misses any of points 1 to 6.
