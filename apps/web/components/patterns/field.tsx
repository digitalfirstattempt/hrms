"use client";

import { cloneElement, isValidElement, useEffect } from "react";
import { useFormErrors } from "@/components/patterns/form";
import { Label } from "@/components/ui/label";
import { fieldMessage } from "@/lib/api/errors";

type ControlProps = { id?: string; "aria-invalid"?: boolean; "aria-describedby"?: string };

/**
 * Label, control and error for a form field in a sheet. The error's id is `<id>-error`. Inside a
 * `Form`, the API's validation sentence for `name` (default: `id`, the API's property name) shows
 * here too, and the control (the child whose `id` is this `id`) gets `aria-invalid` (T-019). A
 * client-side `error` wins over the API's. `hint` is the grey help line under the control.
 */
export function Field({
  id,
  name,
  label,
  required,
  hint,
  error,
  children,
}: {
  id: string;
  /** The API's name for this property when it differs from `id` (`feePaise` for a `fee` input). */
  name?: string;
  label: string;
  required?: boolean;
  hint?: React.ReactNode;
  error?: string | null;
  children: React.ReactNode;
}) {
  const form = useFormErrors();
  const apiName = name ?? id;
  const register = form?.register;
  useEffect(() => register?.(apiName), [register, apiName]);

  const message = error ?? fieldMessage(form?.error, apiName);
  const control =
    message && isValidElement<ControlProps>(children) && children.props.id === id ? cloneElement(children, invalidProps(id, message)) : children;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2">
      <Label htmlFor={id}>
        {label}
        {required && (
          <span className="text-danger" aria-hidden>
            *
          </span>
        )}
      </Label>
      {control}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {message && (
        <p id={`${id}-error`} className="text-xs text-danger">
          {message}
        </p>
      )}
    </div>
  );
}

/** `aria-invalid` / `aria-describedby` for a control whose `Field` shows `error`. */
export function invalidProps(id: string, error: string | null) {
  return error ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` } : {};
}
