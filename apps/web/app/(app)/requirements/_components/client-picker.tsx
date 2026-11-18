"use client";

import { OptionPicker, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";
import { PICKER_SIZE, useClientOptions } from "./queries";

/**
 * Picks the active, approved client for a new requirement (T-2052, D-2171) by searching name, industry, city, GSTIN or code
 * (`GET /clients?status=ACTIVE&approvalStatus=APPROVED`, one small page, so client 101 and beyond are as easy to find as the
 * first, T-719).
 */
export function ClientPicker(props: PickerProps) {
  const search = useSettledSearch();
  const { data, error, isPending } = useClientOptions(true, search.q, { status: "ACTIVE", approvalStatus: "APPROVED", pageSize: PICKER_SIZE });
  return (
    <OptionPicker
      {...props}
      id="clientId"
      label="Client"
      placeholder="Search by name, city or code"
      typed={search.typed}
      onType={search.setTyped}
      loadError={error}
      isPending={isPending}
      options={data?.items.map((c) => ({ id: c.id, title: c.name, detail: [c.industry, c.city].filter(Boolean).join(" · ") || "Active client" }))}
      emptyHint={search.q === "" ? "There are no active clients yet. Add a client first." : "No active client matches."}
    />
  );
}
