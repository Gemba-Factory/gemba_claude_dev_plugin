---
name: csharp-quality
description: C# and .NET language rules whose violation changes behaviour - async and cancellation, nullability, LINQ and enumeration, disposal, exceptions, money, time, strings and concurrency. Load before writing, changing or reviewing C# code (.cs), together with backend-conventions, which covers the architecture.
---

# C# code quality

`gemba-dotnet:backend-conventions` says how a backend is laid out. This skill is about the
language: mistakes that compile, pass a quick test and fail in production. Formatting and naming
are the formatter's and `.editorconfig`'s job, not this skill's.

Project conventions (`CLAUDE.md`, `.editorconfig`, analyzer settings) override these rules where
they are more specific.

## What the tools check, and what they leave to you

- `dotnet build` reports the compiler's nullable warnings (`CS86xx`). A change adds none in the
  files it touches.
- The .NET analyzers run on build, but in the default mode most rules are IDE suggestions, not
  build warnings, and code-style rules (`IDExxxx`) do not run on a command-line build unless the
  project sets `EnforceCodeStyleInBuild`. Check the `.csproj` and `Directory.Build.props` for
  `AnalysisMode`, `AnalysisLevel` and `TreatWarningsAsErrors` before assuming a rule is enforced.
- When the repository has an `.editorconfig`, run `dotnet format --include <the files you
  changed>` on the files you wrote: it applies the spacing, import order and line endings the
  file asks for. A reviewer or a test stage, who change no file, run it with
  `--verify-no-changes`.
- Everything below is therefore checked by reading, unless the project's analyzer settings say
  otherwise. Analyzer rule ids are given where one exists, so a project can turn it on.

## Async and cancellation

- Await every `Task`. Never `.Result`, `.Wait()` or `.GetAwaiter().GetResult()` in a request
  path: they block a thread-pool thread and starve the server under load (CA1849).
- `async void` only for event handlers. An exception in one cannot be caught by the caller and
  takes the process down.
- An I/O method takes a `CancellationToken` as its last parameter and passes it to every call
  that accepts one (CA2016). A token that stops at the controller leaves the query running
  after the client has gone.
- Let cancellation through: do not catch `OperationCanceledException` and log it as an error,
  and do not swallow it in a `catch (Exception)`.
- No fire-and-forget (`_ = SendAsync()`). The request's scoped services, the `DbContext` among
  them, are disposed when the request ends. Work that outlives the request goes to the project's
  background queue or a hosted service.
- No `Task.Run` around I/O in a request: it takes a second thread to wait on the first.
- Await a `ValueTask` once and do not store it (CA2012).

## Nullability

- Nullable reference types are on. Handle the null; do not silence it with `!`. A `!` that stays
  has a comment saying why the value cannot be null there.
- `FirstOrDefault`, `SingleOrDefault`, `Find` and dictionary lookups return null or default:
  check before use. Use `Single` when exactly one row must exist, so a duplicate fails loudly.
- DTO properties that must be present are `required`, not initialised with `= null!`.
- No `#nullable disable` and no `#pragma warning disable` for a nullable warning.

## LINQ and enumeration

- Do not enumerate an `IEnumerable` or `IQueryable` twice (CA1851). On a query that is two
  round-trips and two possibly different answers: materialise once.
- Know where a query runs. `AsEnumerable()` or `ToList()` before a `Where` loads the table and
  filters in memory. A method EF cannot translate in a predicate does the same or throws.
- `Any()` to test for existence, not `Count() > 0`.
- Return an empty collection, never null, and expose `IReadOnlyList<T>` rather than a `List<T>`
  the caller can change.
- Do not change a collection while enumerating it.

## Disposal

- `using` or `await using` for what you create: streams, `HttpResponseMessage`, transactions,
  `SemaphoreSlim`. Do not dispose what the container gave you.
- `HttpClient` comes from `IHttpClientFactory` or a typed client. `new HttpClient()` per call
  exhausts sockets.

## Exceptions

- Catch the exception you can handle, by type. No empty `catch`, and no `catch (Exception)` that
  turns a bug into a default value.
- Rethrow with `throw;`. `throw ex;` discards the stack trace.
- Expected outcomes (not found, validation, a business rule) are not exceptions for control
  flow: use the project's result or domain-error mechanism (`backend-conventions`, "Errors").

## Money, time and text

- Money is `decimal`. `double` and `float` lose cents.
- Timestamps are UTC, and the current time comes from the project's clock (`TimeProvider` or its
  own abstraction), never `DateTime.Now`: local time changes with the server, and a hard-wired
  clock cannot be tested.
- Compare strings with an explicit `StringComparison`. `ToLower()` on both sides is
  culture-dependent and wrong in some locales.
- Parse and format machine-readable values (numbers, dates in files, payloads, keys) with
  `CultureInfo.InvariantCulture`.
- Log with message templates and named placeholders, not string interpolation (CA2254): the
  values stay searchable and the template is not rebuilt per call.

## Types and concurrency

- A `switch` over an enum or a closed set handles every member, and its default arm throws.
  A silent default hides the member added next year.
- Override `Equals` and `GetHashCode` together. A `record` compares by value, but a collection
  inside it still compares by reference.
- A `DbContext` is not thread-safe: no `Task.WhenAll` over queries on the same context.
- Never `await` inside a `lock`. Use `SemaphoreSlim.WaitAsync` and release it in `finally`.
- Shared static state is immutable or a concurrent collection.

## For a reviewer

A violation of a rule in this skill is a defect, not a preference: report it with `file:line`,
the rule, and what goes wrong at run time. Do not report formatting or naming the formatter and
`.editorconfig` own.
