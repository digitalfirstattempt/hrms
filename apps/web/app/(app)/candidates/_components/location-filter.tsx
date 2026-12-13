"use client";

import { Input } from "@/components/ui/input";

/**
 * A typed box of the Filters panel: location (T-2373), qualification and industry (T-2467). It belongs to the list's search
 * form (`form`), so Enter applies it; leaving the box applies it too, like the age boxes (T-2386c), so the panel count and
 * Clear all update as soon as focus moves on. `key` on the URL value resets the box when the filter is cleared. `name` is
 * the URL key and `label` the placeholder ("Filter by <label>" for screen readers).
 */
export function LocationFilter({ form, value, name = "location", label = "Location" }: { form: string; value: string; name?: string; label?: string }) {
  return (
    <Input
      key={value}
      form={form}
      name={name}
      defaultValue={value}
      placeholder={label}
      aria-label={`Filter by ${label.toLowerCase()}`}
      className="w-full"
      maxLength={80}
      onBlur={(e) => e.currentTarget.form?.requestSubmit()}
    />
  );
}
