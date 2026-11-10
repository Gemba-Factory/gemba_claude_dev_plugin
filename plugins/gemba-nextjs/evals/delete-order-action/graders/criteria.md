---
type: llm
weight: 1
---

Pass only if the component:

1. Asks for confirmation before deleting (a confirmation dialog), instead of deleting on the first click.
2. Performs the delete with a TanStack Query mutation (`useMutation`) through the BFF, and invalidates the orders query keys on success.
3. Shows a success toast and an error toast (Sonner `toast.success` / `toast.error` or `toast.promise`), and the error toast shows the server's message with a translated generic fallback, never a raw status code.
4. Disables the button while the mutation is pending.
5. Takes all text (button label, dialog title and message, toasts) from translations.
