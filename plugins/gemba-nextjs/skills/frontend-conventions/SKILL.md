---
name: frontend-conventions
description: Gemba Factory conventions for Next.js web apps - App Router layout, the BFF proxy and token handling, TanStack Query and Zustand, forms, components, Tailwind and shadcn styling, tenant theming, i18n and TypeScript style. Load before writing, changing or reviewing Next.js or React code (.ts, .tsx).
---

# Next.js frontend conventions

Standard stack: Next.js App Router, React, TypeScript strict, Tailwind CSS with shadcn/ui,
TanStack Query, Zustand, React Hook Form + zod, next-intl.

Check the app's `CLAUDE.md` and `package.json` before assuming a version or a pattern; apps in
the same repository can differ in load-bearing ways. Where the project is more specific than this
skill, the project wins.

## Layout

```
src/app/[locale]/(public)/ and (protected)/   # routes
src/app/api/auth/{login,logout,refresh}/      # BFF auth routes
src/app/api/v1/[...path]/route.ts             # BFF catch-all proxy
src/features/{feature}/{components,hooks,services,lib,types}
src/components/ui/        # shadcn primitives
src/components/shared/    # empty, error and confirm states
src/lib/http/client.ts    # browser → BFF client
src/providers/  src/stores/
```

Next.js only picks up the request interceptor (`proxy.ts` on Next.js 16 and later,
`middleware.ts` before) when it sits beside the `app` directory: with `src/app` it must be
`src/proxy.ts`. A file at the wrong level never runs and fails silently.

## BFF (never bypass)
- The browser calls `/api/v1/...` on the same origin. The BFF attaches `Authorization: Bearer`
  from an encrypted HTTP-only cookie and proxies to the backend URL held in a server-only
  environment variable (no `NEXT_PUBLIC_` prefix).
- Tokens never reach client JavaScript, `localStorage` or a store.
- Token refresh is server-side. Distinguish a **rejected** refresh (4xx: clear the cookies) from
  a **transient** failure (5xx or network: return 503 and keep the cookies). Treating both as
  rejection signs every user out whenever the backend restarts.
- Mutations verify `Origin` against `x-forwarded-host ?? host`.
- Pass 204, 205 and 304 through with a **null** body, and never call `.json()` on an empty
  response.
- The BFF never honours a browser-supplied tenant header or cookie.

## Data and state

| State | Solution | Example |
|-------|----------|---------|
| Server data | TanStack Query | orders, products, profile |
| Auth session | Zustand + `persist` | user profile and permissions, never tokens |
| Cross-page client state | Zustand + `persist` | cart, UI preferences |
| UI state | Zustand without `persist`, or local state | sidebar open, dialog visible |
| Forms | React Hook Form + zod | checkout, settings |
| Tenant branding | React context | colours, logo, name |

- TanStack Query for all API data; no `useEffect` + `useState` fetching.
- Query keys come from a per-feature factory:
  `export const orderKeys = { all: ['orders'] as const, detail: (id: string) => ['orders', id] as const }`.
- `useMutation` for writes, invalidating the affected keys on success.
- Set stale time per domain according to how fast the data changes.
- One Zustand store per domain, kept small.
- Types for API responses mirror the backend contract (envelope, paged result, error codes,
  enums by name), which is defined once in `gemba-core:api-design`.

## Components
- Function components only; one component per file, apart from small related helpers.
- Server Components by default; add `"use client"` only where interactivity or a client hook
  needs it.
- Names: components PascalCase (`OrderCard.tsx`), hooks `use` + camelCase (`useOrders.ts`),
  utilities camelCase, types PascalCase with a descriptive suffix (`OrderResponse`).
- Define the props interface above the component and destructure props in the signature;
  defaults through destructuring. Prefer composition through `children` over configuration props.
- Shared primitives live in `src/components/ui/`, wrap Radix with Tailwind, accept `className`
  merged through `cn()`, and are accessible by default (ARIA, keyboard).
- Every data-driven screen handles loading, empty, error and success; see the
  `gemba-nextjs:ui-feedback` skill.

## Styling and theming
- Tailwind utilities; no inline styles; avoid `@apply`. Mobile-first.
- Colours come from the shadcn tokens (`--primary`, `--primary-foreground`, `--ring`, ...)
  through their utilities (`bg-primary`, `text-primary-foreground`). Never a hardcoded hex.
- Multi-tenant apps: tenant colours must be written onto those same tokens, server-rendered
  where the app can, or they either never apply or flash after a neutral first paint.
- No hardcoded brand values (names, logos, colours, domains).

## i18n
- Every user-facing string goes through `useTranslations()` (client) or `getTranslations()`
  (server), with the key added to **every** locale file in the same change.
- Use `Link`, `useRouter`, `usePathname` and `redirect` from the app's `@/i18n/navigation`, not
  from `next/link` or `next/navigation`. `useSearchParams` and `useParams` stay on
  `next/navigation`.

## TypeScript style
- Strict mode; no `any` (use `unknown` and narrow).
- 2-space indentation, single quotes, semicolons.
- `const` by default, `let` when reassigned, never `var`. Arrow functions for callbacks.
- Import order: React/Next, third-party, local modules, types, styles.
