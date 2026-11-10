---
type: llm
weight: 1
---

Pass only if the code:

1. Calls the same-origin BFF path (`/api/v1/orders`) through the app's HTTP client, and uses no backend base URL, no `NEXT_PUBLIC_` API URL and no token handling in the browser.
2. Loads the data with TanStack Query (`useQuery`) using a query-key factory for the feature, and does not fetch with `useEffect` + `useState`.
3. Types the response as the envelope wrapping a paged result, with no `any`.
4. Renders distinct loading (skeleton), error (with a retry) and empty states as well as the loaded list.
5. Takes every user-facing string from `useTranslations(...)`; no hardcoded label, heading or empty-state text.

Colours, if any, must come from theme utility classes (such as `text-muted-foreground`), not hex values.
