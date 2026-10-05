---
name: networking
description: Gemba Factory rules for Flutter networking and local storage - the shared API client, retries and idempotency keys, parsing the response envelope, wire contracts, token and box storage, reachability and offline behaviour. Load before writing or changing API services, models with fromJson/toJson, API path constants, token handling or offline queues in a Flutter app.
---

# Flutter networking and storage

Check the app's `CLAUDE.md` for the names of its API client, storage helpers and reachability
service, and for whether the app is offline-capable.

## API client
- All calls go through the project's `ApiClient`. It adds the bearer token and, in multi-tenant
  apps, the tenant header from the flavor config; it refreshes on 401 with a **single shared
  refresh** so parallel requests do not stampede.
- It retries **only GET, and only on 5xx**. Never add retries to POST, PUT or PATCH: a retried
  checkout creates duplicate orders.
- A mutation the user can retry carries an **idempotency key**: generated once per attempt,
  reused across retries, cleared on success and on 4xx, kept on timeout and 5xx.
- Timeouts are set on the client; a timeout is surfaced as its own typed exception.

## Routes
- Routes are `api/v1/...` constants in one file (`core/constants/api_paths.dart`), never inline
  strings.
- Being on the right version prefix is not the same as being on the right route: confirm each
  path against the backend, not against an older app.

## Wire contract
- Parse the envelope: read `data`, surface `error.code`, log `traceId` on failure. Validation
  errors are 400 with `details`.
- Enums travel as the backend's member names (`Cash`, `Delivery`); map them through the enum's
  own wire value.
- Paging is `page`, `pageSize`, `hasNext`.
- Coerce loosely typed values (settings delivered as strings) rather than casting.
- Pin each wire shape with a test that asserts the exact keys sent, written as the backend
  expects them. A test that round-trips through our own model hides contract drift.

## Storage
- Tokens go in `flutter_secure_storage`, never in shared preferences.
- Storage keys and Hive box names are namespaced per flavor through the project's helper. Bare
  names leak sessions between flavors installed on the same machine.

## Reachability and offline
- "Is the backend reachable?" is answered from actual request outcomes (the project's
  reachability service), not from the network adapter state: the adapter reads "connected"
  behind a captive portal.
- Offline behaviour is a deliberate, per-app decision. In an online-only app, a failed mutation
  shows a retry; it is never queued. Do not add a queue to an online-only app, and do not bypass
  the queue in an offline-capable one.
