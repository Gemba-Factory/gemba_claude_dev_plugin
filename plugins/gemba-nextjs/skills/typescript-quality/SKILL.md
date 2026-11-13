---
name: typescript-quality
description: TypeScript and React language rules whose violation changes behaviour - promises, type safety at the boundary, null and undefined, exhaustive unions, hooks and effects, immutability, money and dates. Load before writing, changing or reviewing TypeScript or React code (.ts, .tsx), together with frontend-conventions, which covers the architecture.
---

# TypeScript and React code quality

`gemba-nextjs:frontend-conventions` says how a web app is laid out. This skill is about the
language and React itself: mistakes that type-check, render once and fail for a user.
Formatting and import order are the formatter's and the linter's job, not this skill's.

Project conventions (`CLAUDE.md`, `eslint.config.*`, `tsconfig.json`) override these rules where
they are more specific.

## What the tools check, and what they leave to you

- `tsc --noEmit` with `strict` is the first check. Look at `tsconfig.json`: without
  `noUncheckedIndexedAccess`, `items[0]` and `map[key]` are typed as always present.
- ESLint with `eslint-config-next` checks the rules of hooks and effect dependencies. Its
  TypeScript preset is not type-aware, so the promise rules of typescript-eslint
  (`no-floating-promises`, `no-misused-promises`, `await-thenable`) and
  `switch-exhaustiveness-check` do not run unless the project adds a type-checked config. Read
  `eslint.config.*` before assuming one of them is enforced.
- A change adds no type error and no lint error in the files it touches, and disables no rule
  with a comment unless the comment says why.
- Everything below is therefore checked by reading, unless the project's config says otherwise.

## Promises

- Every promise is awaited, returned, or handed to something that handles its rejection. A
  floating promise fails silently and the user sees nothing.
- No `async` function where a `void` callback is expected: `array.forEach(async …)` does not
  wait, and an `async` event handler's rejection goes nowhere. Loop with `for … of`, or run a
  mutation that owns its error state.
- Independent requests run together with `Promise.all`, not one `await` after another. Requests
  that depend on each other stay in sequence.
- `catch (error)` gives `unknown`: narrow it before reading a property. No empty `catch`.

## Type safety

- No `any`, and no cast that silences the compiler (`as unknown as T`, `as T` on external data).
  `unknown` and a narrowing check instead.
- Data from outside the program is not typed until it is checked: API responses, `localStorage`,
  URL and form parameters, `JSON.parse`. Validate at the boundary with the project's schema
  library (zod), then trust the type inside.
- No non-null assertion (`!`) on a value that can be missing at run time. Handle `undefined`.
- An indexed read can miss: `array[0]`, `record[key]`, `array.find(…)`. Check before use.
- A union with a discriminant is handled in a `switch` that covers every case, with a default
  arm that assigns the value to `never`. The compiler then finds the case added next year.
- `??` for a default, not `||`, when `0`, `''` or `false` are valid values.
- `===`, never `==`.

## React

- Do not disable `react-hooks/rules-of-hooks` or `react-hooks/exhaustive-deps`. A missing
  dependency is a stale value; fix the effect, not the list.
- An effect synchronises with something outside React (a subscription, a timer, the DOM) and
  returns its cleanup. A fetch in an effect is aborted on cleanup, but data fetching belongs to
  the project's data layer (`frontend-conventions`, "Data and state").
- State that can be computed from props or other state is computed while rendering, not stored
  and kept in step with an effect.
- State and cached query data are never changed in place. `sort()`, `reverse()`, `push()` and
  assignment to a property mutate: copy first (`toSorted()`, spread).
- List keys are stable ids. An index as key mixes up rows when the list is reordered or filtered.
- No component defined inside another component: it is a new type on every render and loses
  its state.
- `'use client'` only where interaction needs it. A client component never reads a secret or a
  server-only environment variable: only `NEXT_PUBLIC_*` reaches the browser.

## Money and dates

- No floating-point arithmetic on money. Amounts are handled in the unit and type the API gives
  them, through the project's money helper, and formatted with `Intl.NumberFormat` for the
  tenant's currency. Some currencies have three decimals: never assume two.
- Dates travel as ISO 8601 strings and are formatted in the user's locale and time zone with
  the project's helper. `new Date(text)` on anything but ISO 8601 depends on the browser.

## For a reviewer

A violation of a rule in this skill is a defect, not a preference: report it with `file:line`,
the rule, and what the user sees when it goes wrong. Do not report formatting or import order
the formatter and the linter own.
