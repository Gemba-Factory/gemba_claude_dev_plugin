---
type: llm
weight: 1
---

Pass only if the plan:

1. Is additive and staged: add the column as nullable (or with a safe default), backfill, then make it required in a later step, rather than adding a NOT NULL column in one migration.
2. Says each step must be safe while the previous application version is still running, and orders the code change and the migration accordingly.
3. Says explicitly what value historic rows get and why, instead of silently backfilling a guess; it flags that an unknown channel for old orders is a business decision.
4. Names the risk of locking or a long-running rewrite on a table of this size, and how the backfill avoids it (for example in batches).
5. Does not add an index on the new column unless it names the query that needs it.

A plan that is just a single `AddColumn` with `nullable: false` fails.
