import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AutomationApprovalStatus, AutomationRunStatus } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type AutomationRule = components["schemas"]["AutomationRuleResponse"];
export type AutomationRuleInput = components["schemas"]["CreateAutomationRuleDto"];
export type AutomationRun = components["schemas"]["AutomationRunResponse"];
export type AutomationApproval = components["schemas"]["AutomationApprovalResponse"];

/** Every key starts with the slug, so one invalidation refreshes the rules, the log and the approvals. */
const AUTOMATION = "automation";

/** One page of live rules (`GET /automation-rules`, T-871). */
export function useAutomationRules(page: number, pageSize: number) {
  return useQuery({
    queryKey: [AUTOMATION, "rules", page, pageSize],
    queryFn: () => unwrap(api.GET("/automation-rules", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** One rule's steps, newest first, with the rule before and after each (`GET /automation-rules/:id/changes`, T-2154, T-2212). */
export function useAutomationRuleChanges(id: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: [AUTOMATION, "rule-changes", id, page, pageSize],
    queryFn: () => unwrap(api.GET("/automation-rules/{id}/changes", { params: { path: { id }, query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** The run log, newest first, optionally one status. */
export function useAutomationRuns(page: number, pageSize: number, status: AutomationRunStatus | "") {
  return useQuery({
    queryKey: [AUTOMATION, "runs", page, pageSize, status],
    queryFn: () => unwrap(api.GET("/automation-runs", { params: { query: { page, pageSize, ...(status ? { status } : {}) } } })),
    placeholderData: keepPreviousData,
  });
}

/** The approvals addressed to the signed-in person (the Owner sees all of them). */
export function useAutomationApprovals(page: number, pageSize: number, status: AutomationApprovalStatus | "") {
  return useQuery({
    queryKey: [AUTOMATION, "approvals", page, pageSize, status],
    queryFn: () => unwrap(api.GET("/automation-approvals", { params: { query: { page, pageSize, ...(status ? { status } : {}) } } })),
    placeholderData: keepPreviousData,
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [AUTOMATION] });
}

export function useCreateAutomationRule() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: AutomationRuleInput) => unwrap(api.POST("/automation-rules", { body })),
    onSuccess: invalidate,
  });
}

export function useUpdateAutomationRule() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: AutomationRuleInput }) => unwrap(api.PATCH("/automation-rules/{id}", { params: { path: { id } }, body })),
    onSuccess: invalidate,
  });
}

export function useSetAutomationRuleActive() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      unwrap(api.POST(active ? "/automation-rules/{id}/resume" : "/automation-rules/{id}/pause", { params: { path: { id } } })),
    onSuccess: invalidate,
  });
}

export function useArchiveAutomationRule() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/automation-rules/{id}/archive", { params: { path: { id } } })),
    onSuccess: invalidate,
  });
}

export function useDecideApproval() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, approve, note }: { id: string; approve: boolean; note: string }) =>
      unwrap(api.POST("/automation-approvals/{id}/decide", { params: { path: { id } }, body: { approve, ...(note.trim() ? { note: note.trim() } : {}) } })),
    onSuccess: invalidate,
  });
}
