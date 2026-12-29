"use client";

import { QueryClientContext, type Mutation } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { unplacedMessages } from "@/lib/api/errors";

type FormErrors = {
  /** The error the form's last submit failed with (a mutation's `error`), or `null`. */
  error: unknown;
  /** API property names a rendered `Field` shows a message for. */
  shown: ReadonlySet<string>;
  /** A `Field` calls this on mount with its API property name; the return value unregisters it. */
  register: (name: string) => () => void;
};

const FormErrorsContext = createContext<FormErrors | null>(null);

/** What a `Field` or `FormErrorNote` reads; `null` outside a `Form`. */
export function useFormErrors() {
  return useContext(FormErrorsContext);
}

/**
 * A `<form>` that knows the error its submit failed with (T-019). A validation 400 carries each
 * sentence under the property that failed: a `Field` with that name shows it next to its input,
 * and `FormErrorNote` shows the rest. Pass the mutation's `error`.
 *
 * A second submit is ignored while a mutation the first one started is in flight (T-2507): a fast double click lands
 * before React re-renders the button as disabled, and used to write the record twice. Once that mutation settles,
 * by success or error, the form submits again.
 *
 * The browser's own submit is always stopped, so a handler need not call `preventDefault`.
 */
export function Form({ error, onSubmit, ...props }: React.ComponentProps<"form"> & { error: unknown }) {
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(new Map());

  const register = useCallback((name: string) => {
    const bump = (by: number) =>
      setCounts((prev) => {
        const next = new Map(prev);
        const count = (next.get(name) ?? 0) + by;
        if (count > 0) next.set(name, count);
        else next.delete(name);
        return next;
      });
    bump(1);
    return () => bump(-1);
  }, []);

  const queryClient = useContext(QueryClientContext);
  const started = useRef<Mutation[]>([]);

  const submitOnce = (event: React.SubmitEvent<HTMLFormElement>) => {
    // Always sent by our code, never by the browser: a handler that forgot this reloaded the page without its query string.
    event.preventDefault();
    const isPending = (mutation: Mutation) => mutation.state.status === "pending";
    if (started.current.some(isPending)) return;
    const pending = () => queryClient?.getMutationCache().getAll().filter(isPending) ?? [];
    const before = new Set(pending());
    onSubmit?.(event);
    started.current = pending().filter((mutation) => !before.has(mutation));
  };

  const value = useMemo(() => ({ error, shown: new Set(counts.keys()), register }), [error, counts, register]);

  return (
    <FormErrorsContext value={value}>
      <form {...props} onSubmit={submitOnce} />
    </FormErrorsContext>
  );
}

/**
 * The form-level error: every sentence no `Field` shows (a conflict, a rule the API checks across
 * fields, a network failure). Renders nothing when the submit has no error or all of it is placed.
 */
export function FormErrorNote({ id }: { id?: string }) {
  const form = useFormErrors();
  if (!form?.error) return null;
  const messages = unplacedMessages(form.error, form.shown);
  if (messages.length === 0) return null;
  return <ErrorNote id={id}>{messages.join(" ")}</ErrorNote>;
}
