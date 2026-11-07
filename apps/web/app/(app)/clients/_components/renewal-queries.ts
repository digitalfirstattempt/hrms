import type { AgreementRenewalView, RateEscalationStatus } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type AgreementRenewalItem = components["schemas"]["AgreementRenewalItem"];
export type ClientAgreement = components["schemas"]["ClientAgreementResponse"];
export type RateEscalation = components["schemas"]["RateEscalationResponse"];
export type RateEscalationItem = components["schemas"]["RateEscalationItem"];
export type CreateEscalationBody = components["schemas"]["CreateRateEscalationDto"];

/** Under the clients slug, so one invalidation refreshes everything about a client (queries.ts). */
const KEY = ["clients", "renewals"] as const;

export interface RenewalListParams {
  view?: AgreementRenewalView;
  q?: string;
  page: number;
  pageSize: number;
}

/** The agreements waiting for (or past) a renewal decision, across the caller's clients (`GET /agreement-renewals`, T-908). */
export function useAgreementRenewals(params: RenewalListParams) {
  return useQuery({
    queryKey: [...KEY, "agreements", params],
    queryFn: () => unwrap(api.GET("/agreement-renewals", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Renews an agreement: the next PDF version, the new dates and the RENEWED status in one request (`POST .../renew`, multipart). */
export function useRenewAgreement(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file, expiresOn, effectiveOn, note, alsoMoveClientContractEnd }: { id: string; file: File; expiresOn: string; effectiveOn: string | null; note: string | null; alsoMoveClientContractEnd: boolean }) =>
      unwrap(
        api.POST("/clients/{clientId}/agreements/{id}/renew", {
          params: { path: { clientId, id } },
          // The generated type lists the form fields; the real body is the multipart form below.
          body: { file: "", expiresOn },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            form.append("expiresOn", expiresOn);
            if (effectiveOn) form.append("effectiveOn", effectiveOn);
            if (note) form.append("note", note);
            if (alsoMoveClientContractEnd) form.append("alsoMoveClientContractEnd", "true");
            return form;
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
  });
}

/** Marks an agreement not renewing or lapsed, with the reason (`POST .../renewal-status`). */
export function useMarkRenewal(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, note }: { id: string; status: "NOT_RENEWING" | "LAPSED"; note: string }) =>
      unwrap(api.POST("/clients/{clientId}/agreements/{id}/renewal-status", { params: { path: { clientId, id } }, body: { status, note } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
  });
}

/** One agreement's renewal steps, newest first; loads only while they are open. */
export function useRenewalChanges(clientId: string, id: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, "changes", id, page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/agreements/{id}/renewal-changes", { params: { path: { clientId, id }, query: { page } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export interface EscalationListParams {
  status?: RateEscalationStatus;
  due?: boolean;
  q?: string;
  page: number;
  pageSize: number;
}

/** Rate escalation schedules across the caller's clients (`GET /rate-escalations`). */
export function useRateEscalationWorklist(params: EscalationListParams) {
  return useQuery({
    queryKey: [...KEY, "escalations", params],
    queryFn: () => unwrap(api.GET("/rate-escalations", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One client's schedules, the active one first (`GET /clients/:clientId/rate-escalations`). */
export function useClientRateEscalations(clientId: string, page: number) {
  return useQuery({
    queryKey: [...KEY, "client", clientId, page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/rate-escalations", { params: { path: { clientId }, query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** One schedule's steps, newest first; loads only while they are open. */
export function useEscalationChanges(clientId: string, id: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, "escalation-changes", id, page],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/rate-escalations/{id}/changes", { params: { path: { clientId, id }, query: { page } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCreateEscalation(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateEscalationBody) => unwrap(api.POST("/clients/{clientId}/rate-escalations", { params: { path: { clientId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
  });
}

export type EscalationStep = { action: "propose"; effectiveFrom: string | null } | { action: "skip"; note: string | null } | { action: "end"; note: string | null };

/** Propose the next revision, skip it, or end the schedule. A proposal adds a PENDING fee revision, so every client query refreshes. */
export function useEscalationStep(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, step }: { id: string; step: EscalationStep }) => {
      const params = { path: { clientId, id } };
      if (step.action === "propose") return unwrap(api.POST("/clients/{clientId}/rate-escalations/{id}/propose", { params, body: { effectiveFrom: step.effectiveFrom } }));
      if (step.action === "skip") return unwrap(api.POST("/clients/{clientId}/rate-escalations/{id}/skip", { params, body: { note: step.note } }));
      return unwrap(api.POST("/clients/{clientId}/rate-escalations/{id}/end", { params, body: { note: step.note } }));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
  });
}
