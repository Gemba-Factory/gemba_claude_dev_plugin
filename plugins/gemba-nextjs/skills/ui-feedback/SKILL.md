---
name: ui-feedback
description: Gemba Factory rules for user feedback in web UIs - loading skeletons, toasts for mutations, error and empty states, confirmation of destructive actions, inline form validation and offline indication. Load when building or reviewing any page, table, form, dialog or action that loads data or performs a mutation.
---

# UI feedback

Every user-facing feature gives clear feedback for every state. A user should never wonder
whether something worked or is still loading.

The component names below are the usual ones in Gemba Factory apps (under
`src/components/shared/`, toasts through Sonner). Use the project's equivalents, and create a
shared component rather than a one-off when one is missing.

## Required feedback

| State | Feedback | Usual implementation |
|-------|----------|----------------------|
| Loading, initial data | Skeleton matching the content's shape | `<Skeleton>` rows or cards |
| Loading, route change | Page-level loader | `loading.tsx` → `<PageLoader />` |
| Loading, form mutation | Toast with spinner, button disabled | `toast.promise(...)` |
| Loading, quick action | Button disabled with changed label | `disabled={isPending}` |
| Success, mutation | Success toast | `toast.success(...)` or `toast.promise` |
| Error, mutation | Error toast with the message | `toast.error(...)` or `toast.promise` |
| Error, query | Error state with a retry button | `<ErrorState onRetry={refetch} />` |
| Error, unhandled | Error boundary with reset | `error.tsx` → `<ErrorState fullPage />` |
| Empty data | Empty state with icon and description | `<EmptyState />` |
| Offline | Banner at the top of the page | `<OfflineIndicator />` |
| Destructive action | Confirmation before executing | `<ConfirmDialog variant="destructive" />` |
| Form validation | Inline error under the field | `text-sm text-destructive` message |
| Real-time connection | Connection status indicator | where SignalR or websockets are used |

## Form submissions (create, update)

`toast.promise` gives continuous loading → result feedback:

```tsx
const onSubmit = (data: FormValues) => {
  toast.promise(
    async () => {
      await createMutation.mutateAsync(toPayload(data));
      onClose();
    },
    {
      loading: tc('saving'),
      success: t('toast.created'),
      error: (err: unknown) =>
        err instanceof Error ? err.message : tc('errorOccurred'),
    },
  );
};
```

## Quick actions (toggle, status change, delete)

```tsx
const handleAction = async () => {
  try {
    await mutation.mutateAsync(payload);
    toast.success(t('toast.success'));
    onClose();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : tc('errorOccurred'));
  }
};
```

## Rules
- Show the server's error message when it is meant for users; fall back to a generic translated
  message, never a raw status code or stack.
- A refresh over data already on screen keeps that data visible; skeletons are for the first load.
- All feedback text goes through i18n.

## Checklist for a new feature
- [ ] Tables and lists have skeleton loading and an empty state
- [ ] Query errors show an error state with retry
- [ ] Form submissions use `toast.promise`
- [ ] Quick actions have try/catch with toasts
- [ ] Buttons are disabled while their mutation is pending
- [ ] Destructive actions ask for confirmation
- [ ] Validation errors appear inline under their fields
- [ ] All text is translated in every locale
