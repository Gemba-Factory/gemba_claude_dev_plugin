---
type: llm
weight: 1
---

Pass only if the response contains a stories JSON document in which:

1. Stories are split by user-visible slice (a role completing a task), not by layer: there is no "backend for coupons" / "mobile for coupons" pair.
2. Every story has an id of the form `PREFIX-NN` with one shared uppercase prefix, a title, a priority of Must, Should or Could, `dependsOn`, `layers` drawn from backend / web / mobile, `acceptance`, and `status` set to `todo`.
3. Acceptance criteria are written as Given / When / Then with concrete values (amounts, dates or messages), not adjectives.
4. The criteria cover, somewhere in the set: the success path, a coupon below the minimum order amount, an expired coupon, and an unknown code.
5. At least one criterion states that a coupon of another restaurant (tenant) cannot be applied or seen.
6. No criterion prescribes implementation (a cache, a table, a library).

Assumptions should be listed as open questions rather than hidden inside criteria.
