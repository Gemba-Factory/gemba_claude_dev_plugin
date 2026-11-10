---
name: backend-conventions
description: Gemba Factory conventions for ASP.NET Core backends - layering, entities, Identity, mapping, dependency injection, controllers, error handling, async, logging, host hardening and C# style. Load before writing, changing or reviewing C# backend code (.cs, .csproj).
---

# .NET backend conventions

The project's `CLAUDE.md` files name the actual projects, base classes and middleware. Read them
first and use the project's names; where they are more specific than this skill, they win.

## Layering

API host (controllers, middleware) → Application (DTOs, service interfaces, validators, pure
logic) → Domain (entities, enums) ← Infrastructure (EF Core, service implementations,
integrations). Domain and Application never reference Infrastructure.

## Entities
- Inherit the project's auditable base class (and its tenant-aware variant in multi-tenant
  projects). `Guid` keys. Timestamps are UTC.
- Read the entity before assuming a field name.
- Entities may guard their own invariants and derive values from their own fields; cross-entity
  orchestration lives in services.

## Identity
- Extend ASP.NET Core Identity, never replace it: `UserManager`, `RoleManager` and `SignInManager`
  for users, roles, passwords, lockout and tokens. No raw user-table queries, no custom hashing.
- Identity tables keep their default `AspNet*` names.

## Mapping and dependencies
- **Forbidden: AutoMapper, Mapster, MediatR.** Mapping is hand-written `ToDto()` / `ToEntity()`
  extension methods in the Application layer; prefer `.Select()` projections in queries. Services
  are called directly through DI.
- A DTO that references another entity by foreign key carries a displayable field (a name or a
  nested DTO) beside the id.
- Constructor injection only; no service locator. Register services per module through extension
  methods.
- Tenant-aware services are scoped and read the tenant from the project's tenant context; never
  parse tenant headers in a service or controller.
- Abstractions must earn their place: no interface for a class with one implementation that is
  never mocked, no generic repository over `DbSet<T>` (inject the `DbContext`), no generics until
  there are two concrete cases.

## Design
- **Thin controllers, focused services.** Controllers do HTTP only; services own business logic;
  validators only validate.
- **One definition per rule.** When a business rule is shared (pricing, availability, a
  capability check), call the one implementation; never re-implement it.
- **Strategy + factory for per-tenant or pluggable integrations** (payments, SMS, delivery
  platforms): a new provider is a new class behind the interface, not an `if/else` branch.
- DTOs and value objects are `record`s; never mutate method parameters.
- Split a class that passes about 300 lines by responsibility. Beyond 3-4 parameters, take a
  request record.

## Controllers
- Explicit kebab-case `api/v1/...` route strings.
- `[Authorize(Policy = ...)]` on every action, built from permission constants. Never
  `[Authorize(Roles = "...")]`. Anonymous endpoints are a deliberate, reviewed list.
- Responses use the project's response envelope and paged result; see the
  `gemba-core:api-design` skill.
- Never return an entity from the API: map it to a DTO.
- XML doc comments and `[ProducesResponseType]` on every action.

## Errors
- Services **throw** specific exception types for expected failures; a global exception
  middleware maps them to the error envelope. Typical mapping: not found → 404 (also used for
  "exists but is not yours"), forbidden → 403, conflict → 409, validation → 400.
- When a client must distinguish a failure, throw a typed exception carrying a stable error
  `Code`, and add its mapping to the middleware before the generic ones.
- Never swallow an exception silently. The only accepted swallow is documented best-effort
  telemetry where the product path must still succeed.
- Validate request DTOs with FluentValidation.

## Async and queries
- `async` all the way with a `CancellationToken` passed through; never `.Result` or `.Wait()`.
- Never `Task.Run` fire-and-forget inside a request; use a hosted service or an outbox.
- `.AsNoTracking()` for reads; avoid N+1 (`Include` or projection); page every list.

## Configuration
- `IOptions<T>` for infrastructure configuration from `appsettings.json`; per-tenant settings come
  from the database. No secrets in source.

## Observability
- Log through injected `ILogger<T>` with message templates, never string interpolation or
  `Console.WriteLine`: `_logger.LogInformation("Order {OrderId} created", orderId)`.
- Context such as the tenant id is added by log enrichment; do not thread it into every message.
- Levels: Information for business events, Warning for recoverable or refused cases, Error for
  failures. Never log secrets or PII.
- Business metrics carry a tenant label in multi-tenant projects.
- Health endpoints: `/health/live` and `/health/ready`.
- The audit trail is separate from logging and is immutable.

## Host hardening
- Rate limiting through ASP.NET Core's built-in `AddRateLimiter`; authentication, OTP and token
  refresh endpoints must be covered. Do not rate-limit per IP an endpoint that all traffic reaches
  through one shared proxy.
- Identity lockout on failed logins; log authentication failures with the IP.
- Production: no stack traces or EF details in error responses, HTTPS + HSTS, CORS limited to
  known frontend origins.
- Verify signatures or API keys on inbound webhooks.
- Pin NuGet versions; run `dotnet list package --vulnerable` when touching dependencies.

## C# style
- File-scoped namespaces; primary constructors where appropriate; one class per file.
- `var` when the type is obvious, explicit types otherwise.
- PascalCase types and methods; methods are verbs with an `Async` suffix when asynchronous;
  `I`-prefixed interfaces; `_camelCase` private fields; booleans phrased as questions (`IsActive`,
  `CanAssign`).
- Follow `.editorconfig` when present.
