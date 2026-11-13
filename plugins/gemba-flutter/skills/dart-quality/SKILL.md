---
name: dart-quality
description: Dart and Flutter language rules whose violation changes behaviour - futures, BuildContext after an await, disposal, null safety and JSON parsing, state immutability, error handling, enums from the API, money and dates. Load before writing, changing or reviewing Dart code (.dart), together with flutter-conventions, which covers the architecture.
---

# Dart and Flutter code quality

`gemba-flutter:flutter-conventions` says how an app is laid out. This skill is about the
language and the framework: mistakes that analyze clean, work on the happy path and crash on a
user's phone. Formatting is `dart format`'s job, not this skill's.

Project conventions (`CLAUDE.md`, `analysis_options.yaml`) override these rules where they are
more specific.

## What the tools check, and what they leave to you

- `flutter analyze` applies the app's `analysis_options.yaml`. A change adds no issue in the
  files it touches, and ignores no lint with a comment unless the comment says why.
- `flutter_lints` includes `use_build_context_synchronously` and `avoid_print`. It does not
  include `unawaited_futures`, `discarded_futures`, `cancel_subscriptions`, `close_sinks` or
  `avoid_dynamic_calls`: read `analysis_options.yaml` before assuming one of them is enforced.
- Everything below is therefore checked by reading, unless the app's lints say otherwise.

## Futures

- Every `Future` is awaited, or passed to `unawaited()` on purpose with its errors handled
  inside. A dropped future fails silently.
- `initState` cannot be `async`: start the work from it and handle the error in the cubit or in
  a `catchError`, never leave it to the zone.
- Independent calls run together with `Future.wait`; dependent ones stay in sequence.

## BuildContext after an await

- After an `await`, check `mounted` (or `context.mounted`) before using `context`: navigation,
  `ScaffoldMessenger`, `Theme`, reading a cubit. The widget may be gone. Do not ignore
  `use_build_context_synchronously`.

## Disposal

- What you create, you release in `dispose` or in the cubit's `close`: `StreamSubscription`
  (cancel), `StreamController` (close), `Timer` (cancel), and every `TextEditingController`,
  `AnimationController`, `ScrollController` and `FocusNode`.
- A cubit or bloc does not `emit` after it is closed: check `isClosed` after an `await` in a
  method that may outlive the screen.

## Null safety and parsing

- No `!` on a value that can be null at run time: an API field, a map lookup, a route argument.
  Handle the null.
- `late` only when the value is certainly set before the first read. Otherwise the app crashes
  with a `LateInitializationError`.
- `firstWhere`, `single`, `reduce` and `first` throw on an empty or unmatched collection. Use
  `firstWhereOrNull` or check first.
- `fromJson` does not trust the payload. `json['total'] as int` crashes when the API sends null
  or a double: read through the project's parsing helpers, with a default or a typed failure.
- No `dynamic` in application code, and no call on a `dynamic` value.

## Enums and models from the API

- An enum value the app does not know must not crash it: map unknown values to a fallback.
  Old versions of the app stay installed long after the backend adds a value.
- A `switch` over an enum or a sealed class covers every case without a silent `default`, so
  the analyzer finds the case added later.

## State

- States are immutable and replaced, never changed in place. Adding to a list held by the
  current state and emitting the same object rebuilds nothing.
- With `Equatable`, every field is in `props`. A missing field means a change that never
  reaches the screen.

## Errors

- Catch what you can handle, with `on SomeException catch (e)`. A bare `catch (e)` also swallows
  `Error`s, which are programming mistakes. No empty `catch`.
- Rethrow with `rethrow`, which keeps the stack trace.

## Money and dates

- No `double` arithmetic on money. Amounts are handled in the unit and type the API gives them,
  through the project's money helper, and formatted for the tenant's currency. Some currencies
  have three decimals: never assume two.
- Dates go to the server in UTC and are shown in local time. `DateTime.parse` keeps the offset
  of its input: convert with `toLocal()` before showing, `toUtc()` before sending.
- Parse user or payload text with `tryParse`, not `parse`.

## Widgets

- `const` constructors wherever the arguments allow, and no I/O or heavy computation in
  `build`. List and layout performance is in `flutter-conventions`.

## For a reviewer

A violation of a rule in this skill is a defect, not a preference: report it with `file:line`,
the rule, and what the user sees when it goes wrong. Do not report formatting `dart format`
owns.
