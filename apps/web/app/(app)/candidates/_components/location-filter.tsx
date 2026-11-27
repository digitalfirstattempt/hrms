"use client";

import { Input } from "@/components/ui/input";

/**
 * The Filters panel's location box (T-2373). It belongs to the list's search form (`form`), so Enter applies it; leaving
 * the box applies it too, like the age boxes (T-2386c), so the panel count and Clear all update as soon as focus moves on.
 * `key` on the URL value resets the box when the filter is cleared.
 */
export function LocationFilter({ form, value }: { form: string; value: string }) {
  return (
    <Input
      key={value}
      form={form}
      name="location"
      defaultValue={value}
      placeholder="Location"
      aria-label="Filter by location"
      className="w-full"
      maxLength={80}
      onBlur={(e) => e.currentTarget.form?.requestSubmit()}
    />
  );
}
