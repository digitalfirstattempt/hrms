"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { OptionPicker, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { requirementCode } from "@/lib/codes";

/** Matches shown at once while searching. */
const PICKER_SIZE = 8;

/** Open requirements the caller works on matching `q`, only `clientId`'s when given (`GET /requirements?status=OPEN`, one small page). */
function useRequirementOptions(q: string, clientId: string | undefined) {
  return useQuery({
    queryKey: ["requirement-picker", q, clientId ?? ""],
    queryFn: () =>
      unwrap(api.GET("/requirements", { params: { query: { q: q || undefined, status: "OPEN", clientId, pageSize: PICKER_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * Picks one open requirement the caller works on by searching title, client or location. Used by "Add to pipeline" and
 * "Assign to requirement"; `clientId` lists only that client's requirements (Add to requirement picks the client first, T-2356).
 */
export function RequirementPicker({ required, clientId, ...props }: PickerProps & { required?: boolean; clientId?: string }) {
  const search = useSettledSearch();
  const { data, error, isPending } = useRequirementOptions(search.q, clientId);
  return (
    <OptionPicker
      {...props}
      required={required}
      id="add-requirement"
      label="Requirement"
      placeholder="Search title, client or location"
      typed={search.typed}
      onType={search.setTyped}
      loadError={error}
      isPending={isPending}
      options={data?.items.map((r) => ({ id: r.id, title: r.title, detail: `${requirementCode(r.code)} · ${r.client.name}`, requiredFields: r.client.requiredSubmissionFields }))}
      emptyHint={clientId ? "This client has no open requirements of yours that match." : "No open requirements of yours match."}
    />
  );
}
