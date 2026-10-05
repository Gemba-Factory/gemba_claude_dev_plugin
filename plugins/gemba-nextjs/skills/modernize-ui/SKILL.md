---
name: modernize-ui
description: Convert a legacy React or Next.js page, component or feature to Gemba Factory's frontend standards - App Router, shadcn/ui with Tailwind, the BFF pattern, TanStack Query, React Hook Form + zod, i18n and strict TypeScript. Use when asked to modernize, migrate or clean up existing frontend code (for example from CRA, Flowbite, MUI, Bootstrap, axios or Redux).
argument-hint: "[app] [page-or-component] (e.g. admin orders, admin settings/general)"
---

# Modernize UI: $ARGUMENTS

Arguments: the app (when the repository has several) and the page, component or feature.

Follow the `gemba-nextjs:frontend-conventions` and `gemba-nextjs:ui-feedback` skills and the
app's `CLAUDE.md`. Behaviour must not change: this is a conversion, not a redesign. Note anything
that looks like a bug and report it rather than fixing it silently.

## 1. Audit
Read the target and list what applies:

- [ ] CRA patterns: class components, `react-router-dom`, `useEffect` data fetching
- [ ] Old UI libraries: Flowbite, MUI core, Bootstrap, custom CSS files
- [ ] Direct backend calls: `axios`, `fetch` to a backend URL, `NEXT_PUBLIC_*` API URLs
- [ ] Tokens in `localStorage` or client state
- [ ] Hardcoded branding: colours, logos, names
- [ ] Hardcoded user-facing strings
- [ ] Manual form handling and validation
- [ ] `any` and missing types
- [ ] Redux, or context used as a store

For a large target, share the audit and the planned order with the user before converting.

## 2. Components → shadcn/ui + Tailwind

| Old | New |
|-----|-----|
| Button, Badge, Card, Tabs, Table, Select | the same-named component in `@/components/ui/` |
| Modal / MUI Dialog | `dialog` |
| TextInput / MUI TextField | `input` |
| Dropdown | `dropdown-menu` |
| Toast | `sonner` |
| Sidebar | `sidebar` |
| Spinner | `skeleton` for content, a spinner only for actions |
| MUI DataGrid | `table` + TanStack Table |
| Custom CSS classes | Tailwind utilities |

Keep a charting or date-picker library the project has approved (check its `CLAUDE.md`); do not
replace it as part of this work. If a needed shadcn component is not in the app yet, add it with
the shadcn CLI rather than writing it by hand.

Colours go through the theme tokens (`bg-primary`, `text-muted-foreground`), conditional classes
through `cn()`.

## 3. Branding

```tsx
// before
<h1 className="text-red-600">Acme Sushi</h1>
<img src="/logo-acme.png" />

// after
<h1 className="text-primary">{tenant.name}</h1>
<img src={tenant.logoUrl} alt={tenant.name} />
```

## 4. API calls → BFF

```typescript
// before
const res = await axios.get(process.env.NEXT_PUBLIC_API_URL + '/orders');

// after
const res = await httpClient.get<ApiResponse<PagedResult<Order>>>('/api/v1/orders');
```

Remove `NEXT_PUBLIC_` backend URLs and any token handling in the browser.

## 5. Data fetching → TanStack Query

```typescript
// before
const [orders, setOrders] = useState([]);
const [loading, setLoading] = useState(true);
useEffect(() => {
  fetchOrders().then(setOrders).finally(() => setLoading(false));
}, []);

// after
const { data, isLoading, isError, refetch } = useOrders(filters);
```

Services go in `src/features/{feature}/services/`, hooks in `hooks/`, with a query-key factory.
Mutations invalidate on success.

## 6. Forms → React Hook Form + zod

```typescript
const schema = z.object({
  name: z.string().min(1, t('validation.required')),
  email: z.string().email(t('validation.email')),
});

const form = useForm<z.infer<typeof schema>>({
  resolver: zodResolver(schema),
  defaultValues: { name: '', email: '' },
});
```

Validation messages are translated. Use the shadcn form components.

## 7. Strings → i18n
Replace every user-facing string with a translation key, added to every locale file. If the app
has no i18n infrastructure yet, run `gemba-nextjs:setup-i18n` first.

## 8. State and types
- Redux or store-like context → Zustand for client state; server data stays in TanStack Query.
- Replace `any` with types in `src/features/{feature}/types.ts` mirroring the API contract.

## 9. Feedback states
Add what the old code lacked: skeletons, empty and error states, toasts, confirmation of
destructive actions.

## 10. Verify
- [ ] No imports from the replaced libraries remain in the converted files
- [ ] All API calls go through the BFF
- [ ] No hardcoded strings, colours or brand values
- [ ] Server Components by default; `"use client"` only where needed
- [ ] Type-check, lint and tests pass
- [ ] The page behaves as before: compare each user action against the old code

Report what was converted, what was left for later, and any behaviour that looked wrong in the
original.
