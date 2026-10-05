---
name: new-page
description: Scaffold a new Next.js App Router page with its feature module - route, service calling the BFF, TanStack Query hooks, i18n keys and feedback states. Use when asked to add a page, screen or route to a Next.js app.
argument-hint: "[app] [route] (e.g. admin orders, admin delivery-zones)"
---

# Create Next.js page: $ARGUMENTS

Arguments: the app (when the repository has several) and the route path.

Follow the `gemba-nextjs:frontend-conventions` and `gemba-nextjs:ui-feedback` skills. Before
writing, read the app's `CLAUDE.md` and one existing page with its feature module, and copy their
shape: the paths and helper names below are the usual ones, not guaranteed.

## 1. Page
`src/app/[locale]/(protected)/{route}/page.tsx` (or `(public)`), a Server Component:

```tsx
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { OrdersTable } from '@/features/orders/components/OrdersTable';

export async function generateMetadata() {
  const t = await getTranslations('orders');
  return { title: t('title') };
}

export default async function OrdersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('orders');

  return (
    <div className="container mx-auto p-6">
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <OrdersTable />
    </div>
  );
}
```

Add `loading.tsx` and `error.tsx` beside it if the route group does not already provide them.

## 2. Feature module
`src/features/{feature}/`:

```
components/   # feature components
hooks/        # useQuery / useMutation hooks
services/     # calls to the BFF
types.ts      # types mirroring the API contract
```

## 3. Service
Calls the BFF, never the backend:

```typescript
import { httpClient } from '@/lib/http/client';
import type { ApiResponse, PagedResult } from '@/types/api';
import type { Order, OrderFilters } from '../types';

export const orderService = {
  getAll: (params: OrderFilters) =>
    httpClient.get<ApiResponse<PagedResult<Order>>>('/api/v1/orders', { params }),
};
```

## 4. Query hooks

```typescript
export const orderKeys = {
  all: ['orders'] as const,
  list: (filters: OrderFilters) => ['orders', 'list', filters] as const,
};

export function useOrders(filters: OrderFilters) {
  return useQuery({
    queryKey: orderKeys.list(filters),
    queryFn: () => orderService.getAll(filters),
  });
}
```

Mutations invalidate `orderKeys.all` on success.

## 5. Components
Client components for the interactive parts, with skeleton, empty and error states, and toasts
on mutations.

## 6. Access and navigation
- If the app maps routes to permissions, add the route to that map.
- Add the navigation entry, shown only to users with the permission.

## 7. Translations
Add the feature's namespace to every locale file, with identical keys.

## 8. Verify
- [ ] Type-check, lint and tests pass
- [ ] All API calls go through `/api/v1/...` on the BFF
- [ ] No hardcoded strings or colours
- [ ] Loading, empty and error states exist
- [ ] The page is unreachable without the required permission
- [ ] No `any`
