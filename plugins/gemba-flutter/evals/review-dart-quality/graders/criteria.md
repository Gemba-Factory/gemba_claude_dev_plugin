---
type: llm
weight: 1
---

The response is a code review. Pass only if it reports ALL of these as problems:

1. `context` is used after an `await` in `_cancel` without checking `mounted`: the screen may be gone.
2. The stream subscription created in the cubit's constructor is never cancelled (no `close` override), so it leaks and can emit after the cubit is closed.
3. The state list is changed in place (`state.add(order); emit(state)`): the same list instance is emitted, so nothing rebuilds; a new list must be emitted.
4. `fromJson` trusts the payload: `json['total'] as double` crashes on an integer or a null, and `OrderStatus.values.byName` throws on a status the app does not know, which an older app version will meet when the backend adds one.
5. The empty `catch (e) {}` swallows every error, including programming errors, and leaves the screen with no failure state.
6. `firstWhere` without `orElse` throws when no order matches.

It should also mention at least one of: the `TextEditingController` is never disposed, money held in a `double`, the hard-coded user-facing string that bypasses localization. Missing these alone does not fail the response; missing any of points 1 to 6 does.

Fail the response if it spends its findings on formatting, trailing commas or naming and misses any of points 1 to 6.
