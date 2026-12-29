"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { useStageName } from "@/lib/pipeline-config";
import { nextPickerPage, OptionPicker, pagedPicker, PICKER_PAGE_SIZE, useSettledSearch, type PickerOption } from "./option-picker";

/** Pipeline candidates matching `q` (`GET /submissions`), a small page at a time with the next page on scroll (T-2444b). */
function useSubmissionOptions(q: string, needsJoining: boolean | undefined) {
  return useInfiniteQuery({
    queryKey: ["submission-picker", { needsJoining, q }],
    queryFn: ({ pageParam }) => unwrap(api.GET("/submissions", { params: { query: { needsJoining, q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/**
 * Picks one candidate in the pipeline (a submission) by searching candidate, job or client (optionally only those a joining
 * date may be added for, `needsJoining`). It draws its own `Field`: give it the API's property name as `id`. The chosen one
 * stays named while `value` is its id, whatever a later search lists. Used by Interviews and Joinings.
 */
export function SubmissionPicker({ id, label, value, onChange, needsJoining, error }: { id: string; label: string; value: string; onChange: (id: string) => void; needsJoining?: boolean; error?: string | null }) {
  const search = useSettledSearch();
  const stageName = useStageName();
  const submissions = pagedPicker(useSubmissionOptions(search.q, needsJoining));
  const [picked, setPicked] = useState<PickerOption | null>(null);
  return (
    <OptionPicker
      {...submissions.props}
      id={id}
      label={label}
      placeholder="Search candidate, job or client"
      selected={picked?.id === value ? picked : null}
      onSelect={(option) => {
        setPicked(option);
        onChange(option.id);
      }}
      error={error ?? undefined}
      typed={search.typed}
      onType={search.setTyped}
      options={submissions.items?.map((s) => ({ id: s.id, title: s.candidate.name, detail: [s.requirement.title, s.requirement.client.name, stageName(s.stage)].join(" · ") }))}
      emptyHint="No candidates found."
    />
  );
}
