---
name: new-feature
description: Scaffold a new Flutter feature - model, service, BLoC or Cubit, page, widgets, dependency injection, localization keys and tests. Use when asked to add a feature, screen or module to a Flutter app.
argument-hint: "[app] [feature-name] (e.g. pos table-management, delivery orders)"
---

# Create Flutter feature: $ARGUMENTS

Arguments: the app (when the repository has several) and the feature name.

Follow the `gemba-flutter:flutter-conventions`, `gemba-flutter:networking` and
`gemba-flutter:testing` skills. Before writing, read the app's `CLAUDE.md` and one existing
feature end to end, and copy its shape: the helper names below (`ApiClient`, `sl`,
`AppLocalizations`) are the usual ones, not guaranteed.

## 1. Structure
`lib/features/{feature}/`:

```
bloc/      {feature}_bloc.dart, {feature}_event.dart, {feature}_state.dart   (or a cubit)
models/    {feature}.dart
pages/     {feature}_page.dart
services/  {feature}_service.dart
widgets/
```

Choose a Cubit when the state is simple (load and show); a Bloc when there are several events
or ordering matters.

## 2. Model
Immutable, with `fromJson` reading the backend's exact keys. Enums map through their wire value.
Check the shared core package for an existing model first.

```dart
class DeliveryZone {
  const DeliveryZone({required this.id, required this.name, required this.fee});

  factory DeliveryZone.fromJson(Map<String, dynamic> json) => DeliveryZone(
        id: json['id'] as String,
        name: json['name'] as String,
        fee: (json['fee'] as num).toDouble(),
      );

  final String id;
  final String name;
  final double fee;
}
```

## 3. Service
Add the routes to the API path constants, then:

```dart
class DeliveryZoneService {
  DeliveryZoneService(this._api);

  final ApiClient _api;

  Future<List<DeliveryZone>> getAll({int page = 1, int pageSize = 20}) async {
    final response = await _api.get(
      ApiPaths.deliveryZones,
      query: {'page': page, 'pageSize': pageSize},
    );
    final items = (response['data']['items'] as List).cast<Map<String, dynamic>>();
    return items.map(DeliveryZone.fromJson).toList();
  }
}
```

Match the project's `ApiClient` signature and envelope helpers rather than this sketch. Mutations
that the user can retry carry an idempotency key.

## 4. State

```dart
sealed class DeliveryZonesState extends Equatable {
  const DeliveryZonesState();
}

final class DeliveryZonesLoading extends DeliveryZonesState {
  const DeliveryZonesLoading();
  @override
  List<Object?> get props => [];
}

final class DeliveryZonesLoaded extends DeliveryZonesState {
  const DeliveryZonesLoaded(this.items, {this.isRefreshing = false});
  final List<DeliveryZone> items;
  final bool isRefreshing;
  @override
  List<Object?> get props => [items, isRefreshing];
}

final class DeliveryZonesFailure extends DeliveryZonesState {
  const DeliveryZonesFailure(this.code);
  final String? code;
  @override
  List<Object?> get props => [code];
}
```

- Bare loading only on the first load; a refresh keeps the items and sets `isRefreshing`; a
  failed refresh keeps the stale items.
- Catch the project's typed exceptions and emit a failure state carrying an error code, not
  `e.toString()`.

## 5. Page and widgets

```dart
class DeliveryZonesPage extends StatelessWidget {
  const DeliveryZonesPage({super.key});

  @override
  Widget build(BuildContext context) {
    return BlocProvider(
      create: (_) => sl<DeliveryZonesCubit>()..load(),
      child: const _DeliveryZonesView(),
    );
  }
}
```

The view switches over the sealed state with a `switch` expression and handles loading, loaded,
empty and failure (with retry). Side effects go in a `BlocListener`. Strings come from
localization, colours from the theme.

## 6. Dependency injection
In `lib/core/di.dart`:

```dart
sl.registerLazySingleton(() => DeliveryZoneService(sl()));
sl.registerFactory(() => DeliveryZonesCubit(sl()));
```

## 7. Localization and navigation
Add the keys to every language, then the route and the entry point in the app's navigation.

## 8. Tests
`test/features/{feature}/`:
- bloc or cubit: first load succeeds, first load fails, refresh fails and keeps the list;
- service: the request path and parameters, and parsing of a response and of an error envelope;
- page: loading, loaded, empty and failure render.

## 9. Verify
- [ ] `flutter analyze` and `flutter test` pass
- [ ] All calls go through the API client; routes are constants
- [ ] No hardcoded strings or colours
- [ ] Bloc or cubit registered as a factory, service as a lazy singleton
- [ ] A refresh never blanks the list
- [ ] `dart format` run on the edited files only
