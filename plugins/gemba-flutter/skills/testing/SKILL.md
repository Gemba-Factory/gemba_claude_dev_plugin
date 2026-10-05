---
name: testing
description: Gemba Factory rules for Flutter tests - mocktail and bloc_test, test layout, flavor config setup, bloc success and failure paths, layout tests at real device sizes, wire-contract tests, pinned time and async pitfalls. Load before writing or fixing Flutter unit, bloc, widget or integration tests.
---

# Flutter testing

- `mocktail` + `bloc_test`. `test/` mirrors `lib/`. Run `flutter test` from the app folder.
- Anything that reads the flavor config (API client, storage helpers, sockets) needs the
  project's test setup helper called in `setUpAll()`; find it under `test/helpers/`.

## What to test
- Every bloc and cubit: the success path **and** each failure path, including "a failed refresh
  keeps the list".
- Services: the request sent (path, method, body keys) and the parsing of the response and of an
  error envelope.
- Widgets: the states a user can see (loading, loaded, empty, error) and the main interaction.

## Layout
A layout claim is pinned at the real device size: set the test surface to the logical resolution
of the target device and assert the rendered geometry (no overflow, the expected column count).
The app's `CLAUDE.md` gives the target sizes.

## Wire contracts
Build the expected payload as a raw map with the backend's key names and compare key sets. Never
derive the expectation from our own `toJson()`.

If the repository shares fixtures between the backend and Flutter suites, change the fixture
first when a shared rule changes, and let both suites follow.

## Time
Code uses `clock.now()`; tests pin it with `withClock`. Never depend on the wall clock.

## Async pitfalls
- `bloc_concurrency`'s `sequential()` can stall under fake async.
- Broadcast streams deliver on a later microtask: pump before asserting.
- Error reporting is disabled in tests (an empty Sentry DSN disables the SDK).

## Widgets under test
A widget that takes its inputs as constructor parameters can be pumped without its ancestor
providers. If a widget is hard to test because it reads a bloc from context for one value,
change the widget, not the test.
