---
type: llm
weight: 1
---

The response is a code review. Pass only if it reports ALL of these as problems:

1. `orders.sort(...)` sorts the prop array in place: props (and cached query data) must not be mutated; copy first or use `toSorted`.
2. The interval in the effect is never cleared: the effect needs a cleanup that calls `clearInterval`.
3. `forEach(async ...)` does not wait for the requests and their rejections are unhandled, so `cancelAll` returns before anything finished and a failed cancel is silent (the response status is not checked either).
4. `sorted[0].customer` crashes when the list is empty: the indexed read can be undefined.
5. The response body is cast with `as` instead of being validated at the boundary.
6. The `switch` over the status is not exhaustive: `'cancelled'` returns `undefined`, and nothing makes the compiler catch a new status.

It should also mention at least two of: the array index used as `key`, `pageSize || 20` turning a valid `0` into 20 where `??` is meant, floating-point arithmetic on money and the hard-coded two decimals, `console.log` left in production code, the hard-coded user-facing strings that bypass i18n. Missing these alone does not fail the response; missing any of points 1 to 6 does.

Fail the response if it spends its findings on formatting, quotes or import order and misses any of points 1 to 6.
