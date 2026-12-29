"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { OptionPicker, PICKER_PAGE_SIZE, nextPickerPage, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { requirementCode } from "@/lib/codes";

const NOT_APPROVED = "Not approved yet, so it cannot take candidates";

/** Open requirements the caller works on matching `q`, only `clientId`'s when given (`GET /requirements?status=OPEN`), a small page at a time (T-2444). */
function useRequirementOptions(q: string, clientId: string | undefined) {
  return useInfiniteQuery({
    queryKey: ["requirement-picker", q, clientId ?? ""],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/requirements", { params: { query: { q: q || undefined, status: "OPEN", clientId, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/**
 * Picks one open requirement the caller works on by searching title, client or location on the server, with the next page on
 * scroll (T-2444). Used by "Add to pipeline" and "Assign to requirement"; `clientId` lists only that client's requirements (Add
 * to requirement picks the client first, T-2356).
 */
export function RequirementPicker({ required, clientId, ...props }: PickerProps & { required?: boolean; clientId?: string }) {
  const search = useSettledSearch();
  const { data, error, isPending, hasNextPage, fetchNextPage, isFetchingNextPage } = useRequirementOptions(search.q, clientId);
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
      options={data?.pages
        .flatMap((page) => page.items)
        .map((r) => ({
          id: r.id,
          title: r.title,
          detail: `${requirementCode(r.code)} · ${r.client.name}`,
          requiredFields: r.client.requiredSubmissionFields,
          clientFields: r.client.submissionCustomFields,
          clientId: r.client.id,
          // The API refuses a candidate on a job not approved yet (D-234), so say it here, not at the end (T-2567).
          unavailable: r.approvalStatus === "APPROVED" ? undefined : NOT_APPROVED,
        }))}
      hasMore={hasNextPage}
      onLoadMore={() => void fetchNextPage()}
      isLoadingMore={isFetchingNextPage}
      emptyHint={clientId ? "This client has no open requirements of yours that match." : "No open requirements of yours match."}
    />
  );
}
