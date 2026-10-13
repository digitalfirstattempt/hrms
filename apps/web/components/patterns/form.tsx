"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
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
 */
export function Form({ error, ...props }: React.ComponentProps<"form"> & { error: unknown }) {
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

  const value = useMemo(() => ({ error, shown: new Set(counts.keys()), register }), [error, counts, register]);

  return (
    <FormErrorsContext value={value}>
      <form {...props} />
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
  return (
    <p id={id} role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
      {messages.join(" ")}
    </p>
  );
}
