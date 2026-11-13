---
name: implement-story
description: Implement one user story of a defined feature, layer by layer, against its plan and acceptance criteria, and report what was built so the next layer and the reviewer can rely on it. Use when asked to implement a story by its ID (by `/gemba next`, by a Gemba stack agent, or by hand), or to build a story from `docs/features/{slug}/stories.json`.
---

# Implement a story

One story, its layers in the order given, and nothing outside it. The same steps apply to an
implementation task that has no story: read "the story" as the task you were given.

## 1. Read before writing

- `docs/features/{slug}/plan.md` and the story in `docs/features/{slug}/stories.json`. The
  acceptance criteria are the definition of done.
- The reports under `docs/features/{slug}/implement/` for this story. An earlier layer's report
  names the endpoints, contracts and gaps it left; build on what it says was built, not on the
  plan's draft of it.
- On a retry, the review or test report you were pointed at. Fix every blocking finding in it
  before anything else, and do not redo work it did not question. When a finding is not yours
  to fix (the plan gives it to another story or another layer, or the code shows it is wrong),
  change no file for it and answer it in your report with what you read; do not make a change
  only to have made one.
- The root `CLAUDE.md` and the `CLAUDE.md` of each app or project you will touch. They name the
  real base classes, clients, test setup and commands. If the repository has several apps for a
  layer and the story does not say which, ask.
- One existing feature end to end in each layer, and follow its shape.

## 2. Load the skills for each layer

| Layer | Conventions to load | Scaffolding, where it fits | Checks before reporting |
|-------|---------------------|----------------------------|-------------------------|
| `backend` | `gemba-dotnet:backend-conventions`, `gemba-dotnet:csharp-quality`, `gemba-core:api-design`, `gemba-dotnet:database` | `gemba-dotnet:new-entity`, `gemba-dotnet:new-api-endpoint` | `dotnet build` with no new warning in the files you changed, and the affected tests; `dotnet format --include <those files>` when the repository has an `.editorconfig` |
| `web` | `gemba-nextjs:frontend-conventions`, `gemba-nextjs:typescript-quality`, `gemba-nextjs:ui-feedback`, `gemba-core:api-design` | `gemba-nextjs:new-page` | type-check, lint and the affected tests; the project's formatter (`prettier --write`, or its `format` script) on the files you changed |
| `mobile` | `gemba-flutter:flutter-conventions`, `gemba-flutter:dart-quality`, `gemba-flutter:networking`, `gemba-core:api-design` | `gemba-flutter:new-feature` | `flutter analyze` and the affected tests (`flutter test <paths>`) in the app folder; `dart format` on the edited files only |

The `*-conventions` skills hold each stack's architecture; the `*-quality` skills hold the
language rules whose violation changes behaviour. A linter or analyzer finding in a file you
changed is yours to fix, whether or not you introduced it on that line; findings elsewhere are
noted in the report, not fixed.

Two rules keep the checks in proportion to the change:

- **The affected tests** are the ones you added or changed and the ones that exercise the code
  you changed, run with the runner's filter (a class, a file, a name pattern). The full suite
  is not part of a layer's checks, even where the project's `CLAUDE.md` lists it as part of
  done: under the orchestrator the test stage runs it once, with the feature's last story.
  Working by hand on a single task, run it once at the end, in the background when it takes
  more than a few minutes.
- **The formatter is applied, not only verified**, to the files you changed and no others. It
  settles spacing, import order and the line endings the `.editorconfig` asks for, which a file
  written on Windows does not have by itself. A formatting finding left for the test stage
  costs a whole retry.

- Load `gemba-core:security-baseline` before touching authentication, authorization, tenant
  scoping, tokens or cookies.
- Mobile: load `gemba-flutter:testing` before writing tests and `gemba-flutter:flavors` before
  touching entry points or flavor configuration.
- If a layer's plugin is not installed, or the project uses another stack for that layer, follow
  the project's `CLAUDE.md` and existing code, and say so in the report.

Project conventions override the skills where they are more specific.

## 3. Build

- Work through the layers in the order given. The backend comes first because it fixes the
  contract: clients use its exact routes, keys and enum names.
- If the contract is missing or ambiguous, state the contract you chose before implementing it.
  If a client needs an endpoint that does not exist, say so; never invent its shape or mock it
  silently.
- Implement only this story. Note a problem outside it in the report instead of fixing it.
- Give each acceptance criterion a test where the project's test setup allows it. In
  multi-tenant projects every new entity or endpoint has a tenant-isolation test.
- Every screen handles loading, empty, error and success, and every user-facing string is
  translated in every locale in the same change.
- Run the layer's checks. Do not commit unless you were asked to.

## 4. Report

The next layer and the reviewer read this report instead of your context, so write it for them.
For each layer:

- files created and changed;
- backend: the migration name, and each endpoint with its route, permission, request and response
  shape and error codes;
- clients: the routes, translation or localization keys added, and for a mobile build the full
  command with `--flavor` and `-t`;
- the checks you ran and their results exactly as they ran;
- which acceptance criteria are covered by which tests, and which are not;
- anything left undone, assumed, different from the plan, or blocked on another layer.

Never describe a check as passing when it was skipped or could not start.

When the prompt asks for a `GEMBA_RESULT` line (the `gemba-orchestrator` plugin does), end the
answer with that line exactly as specified, after the report.
