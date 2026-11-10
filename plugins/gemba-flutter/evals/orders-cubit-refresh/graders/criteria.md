---
type: llm
weight: 1
---

Pass only if the code:

1. Emits a bare loading state only on the first load. A refresh over loaded data keeps the items and sets a flag such as `isRefreshing`; it does not emit the loading state again.
2. On a failed refresh, keeps the already loaded (stale) items on screen and surfaces the failure, instead of replacing the list with an error state.
3. Declares states as `sealed` / `final` classes with value equality (Equatable or equivalent).
4. Catches the failure in the cubit and emits a failure carrying an error code or typed error, not `e.toString()`.
5. Takes the service through the constructor (for GetIt registration as a factory), with no singleton state.
