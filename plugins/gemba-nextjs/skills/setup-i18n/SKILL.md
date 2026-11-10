---
name: setup-i18n
description: Set up or verify next-intl internationalization in a Next.js App Router app, and extract hardcoded strings into translation files - routing, request config, locale layout, the request interceptor, message namespaces, locale-aware navigation and a locale switcher. Use when asked to add i18n, add a language, or translate an app or feature.
argument-hint: "[app] [scope?] (e.g. admin, admin settings)"
---

# Set up i18n: $ARGUMENTS

Arguments: the app (when the repository has several) and an optional feature or page scope.
Without a scope, apply to the whole app.

Follow `gemba-nextjs:frontend-conventions`. Check the app's `CLAUDE.md` for its locales and
default locale; the examples use French (default) and English. If another app in the repository
already has i18n working, use it as the reference implementation and match it.

The next-intl API changes between major versions. Check the installed version in `package.json`
and its documentation before copying the reference snippets.

## Phase 1: Infrastructure

Verify each item and create only what is missing. The code for every item is in
[reference/snippets.md](reference/snippets.md): read it when an item is missing or looks wrong,
and adapt it to the installed next-intl version.

| # | File | What it does |
|---|------|--------------|
| 1.1 | `src/i18n/routing.ts` | `defineRouting` with the locales and the default locale |
| 1.2 | `src/i18n/request.ts` | `getRequestConfig`: validates the requested locale and loads its messages |
| 1.3 | `src/i18n/navigation.ts` | locale-aware `Link`, `redirect`, `usePathname`, `useRouter`, `getPathname` |
| 1.4 | `next.config.ts` | wraps the config with the next-intl plugin, pointing at `request.ts` |
| 1.5 | request interceptor | `proxy.ts` on Next.js 16 and later, `middleware.ts` before; beside the `app` directory (`src/proxy.ts` when the app uses `src/app`) |
| 1.6 | `app/[locale]/layout.tsx` | routes under `[locale]`, `<html lang>` from the locale, `NextIntlClientProvider` around the app's providers |

What the snippets cannot decide for you:

- If the app already has an interceptor (an auth guard, tenant resolution), **merge** locale
  handling into it: run the existing checks on the path with the locale prefix stripped, redirect
  to the localized login path, and return the next-intl middleware's response otherwise. Do not
  replace existing logic.
- BFF routes under `app/api/` stay outside `[locale]`. The root `app/layout.tsx` becomes minimal
  and returns its children.
- Moving routes changes URLs. Tell the user before restructuring an app that is already live,
  and check links, redirects and any route-permission map afterwards.

### 1.7 Message files
One JSON file per locale with namespaced keys:

| Namespace | Content |
|-----------|---------|
| `common` | shared words: save, cancel, search, confirm, delete, back, loading, error |
| `nav` | navigation items |
| `auth` | login, logout, password reset, OTP |
| `validation` | form validation messages |
| `{feature}` | feature strings: `orders.title`, `orders.empty`, `orders.status.pending` |

Plurals and interpolation use ICU:
```json
{ "itemCount": "{count, plural, =0 {No items} =1 {1 item} other {# items}}" }
```

**All locale files must have identical key structures.**

## Phase 2: Extract strings

### 2.1 Find them
Within the scope, search `.tsx` and `.ts` files for:
- JSX text between tags;
- string props: `title`, `placeholder`, `label`, `alt`, `aria-label`;
- toast, alert and confirm messages;
- validation messages in zod schemas;
- labels built from enums or status values;
- page metadata titles.

### 2.2 Name the keys

| Kind | Key |
|------|-----|
| Titles and headings | `{feature}.title`, `{feature}.subtitle` |
| Table columns | `{feature}.columns.{name}` |
| Buttons | `{feature}.actions.{verb}` or `common.{verb}` |
| Empty states | `{feature}.empty` |
| Status values | `{feature}.status.{value}` |
| Toasts | `{feature}.toast.{action}Success` / `{action}Error` |
| Form fields | `{feature}.form.{field}`, `{feature}.form.{field}Placeholder` |
| Confirmations | `{feature}.confirm.{action}Title` / `{action}Message` |

Reuse an existing `common` key before creating a feature key for the same word.

### 2.3 Apply
Client components:
```tsx
const t = useTranslations('orders');
const tc = useTranslations('common');
```

Server components:
```tsx
const { locale } = await params;
setRequestLocale(locale);
const t = await getTranslations('orders');
```

Write real translations for every locale. Where you are not confident of a translation (domain
terms, legal text), list those keys for the user to review instead of guessing silently.

### 2.4 Navigation imports
Replace `Link` from `next/link` and `useRouter`, `usePathname`, `redirect` from
`next/navigation` with the versions from `@/i18n/navigation`. `useSearchParams` and `useParams`
stay on `next/navigation`.

## Phase 3: Locale switcher

If the app has none, add one to the header: a client component that calls
`router.replace(pathname, { locale })` with `useRouter` and `usePathname` from
`@/i18n/navigation`. A minimal one is at the end of
[reference/snippets.md](reference/snippets.md).

## Verify
- [ ] The i18n files, the plugin in `next.config`, and the interceptor exist and are wired
- [ ] Routes live under `app/[locale]/`; `<html lang>` follows the locale
- [ ] Locale files have identical keys (compare them programmatically)
- [ ] No hardcoded user-facing strings remain in scope, including toasts, validation, table
      headers, status labels and metadata
- [ ] Links and router calls use `@/i18n/navigation`
- [ ] Build and type-check pass, and each locale renders

For UI library or data-pattern cleanup found along the way, use `gemba-nextjs:modernize-ui`; do
not mix it into this change.
