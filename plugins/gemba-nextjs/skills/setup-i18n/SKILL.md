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
and its documentation before copying the snippets below.

## Phase 1: Infrastructure

Verify each item and create only what is missing.

### 1.1 `src/i18n/routing.ts`
```typescript
import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
  locales: ['fr', 'en'],
  defaultLocale: 'fr',
});
```

### 1.2 `src/i18n/request.ts`
```typescript
import { getRequestConfig } from 'next-intl/server';
import { hasLocale } from 'next-intl';
import { routing } from './routing';

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
```

Adjust the import path to where the app keeps `messages/`.

### 1.3 `src/i18n/navigation.ts`
```typescript
import { createNavigation } from 'next-intl/navigation';
import { routing } from './routing';

export const { Link, redirect, usePathname, useRouter, getPathname } =
  createNavigation(routing);
```

### 1.4 `next.config.ts`
```typescript
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

export default withNextIntl(nextConfig);
```

### 1.5 Request interceptor
The file is `proxy.ts` on Next.js 16 and later and `middleware.ts` before, and it must sit beside
the `app` directory (`src/proxy.ts` when the app uses `src/app`).

Locale only:
```typescript
import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';

export default createMiddleware(routing);

export const config = {
  matcher: ['/', '/(fr|en)/:path*', '/((?!api|_next|_vercel|.*\\..*).*)'],
};
```

If the app already has an interceptor (an auth guard, tenant resolution), **merge** locale
handling into it: run the existing checks on the path with the locale prefix stripped, redirect
to the localized login path, and return the next-intl middleware's response otherwise. Do not
replace existing logic.

### 1.6 Routes under `[locale]`
```
app/
  [locale]/
    layout.tsx     # <html lang>, NextIntlClientProvider, the app's providers
    (public)/
    (protected)/
  api/             # BFF routes stay outside [locale]
  layout.tsx       # minimal: returns children
```

Locale layout:
```tsx
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  return (
    <html lang={locale} suppressHydrationWarning>
      <body>
        <NextIntlClientProvider>{/* the app's existing providers */}{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
```

Moving routes changes URLs. Tell the user before restructuring an app that is already live, and
check links, redirects and any route-permission map afterwards.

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

If the app has none, add one to the header:

```tsx
'use client';
import { useLocale } from 'next-intl';
import { usePathname, useRouter } from '@/i18n/navigation';

export function LocaleSwitcher() {
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const next = locale === 'fr' ? 'en' : 'fr';

  return (
    <button
      onClick={() => router.replace(pathname, { locale: next })}
      className="text-sm text-muted-foreground hover:text-foreground"
    >
      {next.toUpperCase()}
    </button>
  );
}
```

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
