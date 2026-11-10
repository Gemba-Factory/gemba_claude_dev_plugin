# next-intl setup snippets

Reference for the `setup-i18n` skill. The next-intl API changes between major versions: check
the installed version in `package.json` and its documentation before copying anything here.
The examples use French (default) and English.

## 1.1 `src/i18n/routing.ts`
```typescript
import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
  locales: ['fr', 'en'],
  defaultLocale: 'fr',
});
```

## 1.2 `src/i18n/request.ts`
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

## 1.3 `src/i18n/navigation.ts`
```typescript
import { createNavigation } from 'next-intl/navigation';
import { routing } from './routing';

export const { Link, redirect, usePathname, useRouter, getPathname } =
  createNavigation(routing);
```

## 1.4 `next.config.ts`
```typescript
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

export default withNextIntl(nextConfig);
```

## 1.5 Request interceptor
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

## 1.6 Routes under `[locale]`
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

## 3 Locale switcher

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
