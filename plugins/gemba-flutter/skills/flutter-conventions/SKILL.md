---
name: flutter-conventions
description: Gemba Factory conventions for Flutter apps - folder architecture, BLoC and Cubit state management, GetIt dependency injection, widget and layout performance, localization, theming and Dart style. Load before writing, changing or reviewing Flutter or Dart code (.dart).
---

# Flutter conventions

Standard stack: Flutter with Material 3, `flutter_bloc`, GetIt, `flutter_secure_storage`, Hive
for local data, Sentry for error reporting, flavors for multi-brand builds.

Read the app's `CLAUDE.md` first: apps in the same repository differ (offline or online-only,
themed or fixed palette, PIN or OTP sign-in). Where the project is more specific than this
skill, the project wins.

## Architecture

```
lib/core/       config (flavor config), constants, network, services, di.dart, localization
lib/features/{feature}/  bloc/ models/ pages/ services/ widgets/
lib/shared/     components, theme, utils, cross-feature services
lib/main.dart + one entry point per flavor and environment
```

- `core/` depends on nothing in `features/` or `shared/`.
- `features/` never import each other. A feature that needs another declares a port, and
  `di.dart` (the composition root) wires the adapter.
- **If the repository has a shared core package, check it before writing a helper** (API client,
  token service, exceptions, storage keys, shared models). App-local copies drift and
  reintroduce fixed bugs. Keep a class app-local only when its shape really differs, and say why.
- One public class per file, snake_case file names. Split a widget whose `build` passes about 80
  lines.

## State management
- **Bloc** for multi-event flows (orders, authentication); **Cubit** for simple state (settings,
  a picker). Events and states are `sealed` / `final` classes; states implement equality.
- Keep blocs thin: business logic lives in services or pure functions that are unit-tested.
- Use `bloc_concurrency` transformers where ordering matters (`droppable` for submit,
  `restartable` for search and fetch).
- Catch exceptions in the bloc or cubit and emit an error state; never catch in widgets. Use the
  project's typed exceptions.
- Side effects (navigation, toasts, dialogs) go in `BlocListener`, never in `build`. Haptics and
  other UI feedback live in widgets, not in cubits.

### Lists never go blank
Emit a bare loading state only on the **first** load. A refresh over loaded data sets an
`isRefreshing` flag and keeps the items; a failed refresh keeps the stale items and surfaces a
retry. Emitting loading over a list rebuilds it and throws the user off their scroll position.
Guard builders with `buildWhen`.

## Dependency injection (GetIt)
- Services: `registerLazySingleton`.
- Blocs holding per-screen state: `registerFactory`, created by `BlocProvider(create:)`. A
  singleton would leak one screen's state into the next.
- App-wide state refreshed from outside the widget tree (push, sockets): lazy singleton, provided
  with `BlocProvider.value`.
- A widget that needs one value from an ancestor bloc takes it as a **constructor parameter**
  resolved by its parent, so it can be pumped in tests without that provider.

## Widgets and performance
- `const` constructors wherever possible; nothing allocated in `build` that could be hoisted;
  `buildWhen` or `BlocSelector` to limit rebuilds.
- Dynamic lists and grids use `.builder` constructors; paginate server lists.
- Keys on list items are stable business ids (`ValueKey(order.id)`), never indexes.
- Pin grid cells with `mainAxisExtent`, not `childAspectRatio`: the latter derives height from
  width and overflows when the column count changes.
- Network images through `CachedNetworkImage` with explicit size, placeholder and error widget.
- Touch targets are at least 48 logical pixels.
- Dispose controllers and cancel subscriptions in `dispose()` / `close()`.

## UI rules
- User-facing strings go through the app's localization (`AppLocalizations`), with every key
  added to every language.
- Colours come from `Theme.of(context).colorScheme` and the project's theme extensions, never a
  raw hex.
- Use the project's standard feedback component (toast or banner) consistently; check the app's
  `CLAUDE.md` before introducing a SnackBar.
- Enums own their wire value; never hand-write a status or payment string at a call site.
- A tenant id or a brand asset appears only in the flavor entry points and flavor assets, never
  in feature code.
- Use `clock.now()` (package `clock`) wherever elapsed time or "today" matters, so tests can pin
  the time.
- Never `print` or `debugPrint` in production code; use the project's logging.

## Dart style
- 2-space indentation; `dart format` on the files you edited only, never on a whole directory.
- Follow `analysis_options.yaml` strictly.
- `final` for variables that are not reassigned; `const` for compile-time constants.
- Trailing commas on multi-line argument lists, parameters and collection literals.
- Named parameters for constructors with three or more arguments.
- `switch` expressions and patterns over `if/else` chains for state handling; records where they
  simplify code.
- Expression bodies for one-line getters and methods.
- Import order: `dart:`, `package:`, relative.
