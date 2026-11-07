import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AGENCY_ACCESS_KEY } from "@/lib/agency-access";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type Subscription = components["schemas"]["SubscriptionResponse"];
export type SubscriptionPlan = components["schemas"]["SubscriptionPlanResponse"];
export type SubscriptionChange = components["schemas"]["SubscriptionChangeResponse"];
export type SubscriptionUsage = components["schemas"]["UsageResponse"];
export type ChoosePlanBody = components["schemas"]["ChoosePlanDto"];

const KEY = "subscription";

/** The agency's subscription (`GET /subscription`). */
export function useSubscription() {
  return useQuery({
    queryKey: [KEY, "current"],
    queryFn: () => unwrap(api.GET("/subscription")),
  });
}

/** The agency's usage against its plan's limits (`GET /subscription/usage`, T-824). */
export function useSubscriptionUsage() {
  return useQuery({
    queryKey: [KEY, "usage"],
    queryFn: () => unwrap(api.GET("/subscription/usage")),
  });
}

/** The plans an agency can choose (`GET /subscription/plans`). */
export function useSubscriptionPlans() {
  return useQuery({
    queryKey: [KEY, "plans"],
    queryFn: () => unwrap(api.GET("/subscription/plans")),
  });
}

/** One page of the subscription's history, newest first (`GET /subscription/changes`). */
export function useSubscriptionChanges(page: number) {
  return useQuery({
    queryKey: [KEY, "changes", page],
    queryFn: () => unwrap(api.GET("/subscription/changes", { params: { query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Every subscription write answers the subscription as it is afterwards; the history refreshes too. */
function useSubscriptionWrite<TVariables>(send: (variables: TVariables) => Promise<Subscription>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (data) => {
      queryClient.setQueryData([KEY, "current"], data);
      void queryClient.invalidateQueries({ queryKey: [KEY, "usage"] });
      // A renewal or a new plan changes what the agency may do: the banner re-reads the access state (T-826).
      void queryClient.invalidateQueries({ queryKey: AGENCY_ACCESS_KEY });
      return queryClient.invalidateQueries({ queryKey: [KEY, "changes"] });
    },
  });
}

export function useSubscribe() {
  return useSubscriptionWrite((body: ChoosePlanBody) => unwrap(api.POST("/subscription/subscribe", { body })));
}

export function useChangePlan() {
  return useSubscriptionWrite((body: ChoosePlanBody) => unwrap(api.POST("/subscription/change", { body })));
}

export function useCancelSubscription() {
  return useSubscriptionWrite<void>(() => unwrap(api.POST("/subscription/cancel")));
}

export function useResumeSubscription() {
  return useSubscriptionWrite<void>(() => unwrap(api.POST("/subscription/resume")));
}

export function useRenewSubscription() {
  return useSubscriptionWrite<void>(() => unwrap(api.POST("/subscription/renew")));
}

export type PlatformSubscription = components["schemas"]["PlatformSubscriptionResponse"];

/** Every agency's access state (`GET /platform/subscriptions`), for the platform operator (T-826, D-750). */
export function usePlatformSubscriptions(page: number, q: string) {
  return useQuery({
    queryKey: [KEY, "platform", page, q],
    queryFn: () => unwrap(api.GET("/platform/subscriptions", { params: { query: { page, q: q || undefined } } })),
    placeholderData: keepPreviousData,
  });
}

/** Suspend (reason required) or reactivate (note optional) an agency; the platform operator only. */
export function usePlatformAccessStep() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { agencyId: string; step: "suspend" | "reactivate"; text: string }) => {
      const params = { path: { agencyId: input.agencyId } };
      if (input.step === "suspend") {
        await unwrap(api.POST("/platform/subscriptions/{agencyId}/suspend", { params, body: { reason: input.text } }));
      } else {
        await unwrap(api.POST("/platform/subscriptions/{agencyId}/reactivate", { params, body: { note: input.text || null } }));
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY, "platform"] }),
  });
}

export type PlatformPlan = components["schemas"]["PlatformPlanResponse"];
export type CreatePlanBody = components["schemas"]["CreatePlanDto"];
export type UpdatePlanBody = components["schemas"]["UpdatePlanDto"];

/** The plan catalogue, inactive ones too, one server page of up to 100 (`GET /platform/subscription-plans`, T-1520). */
export function usePlatformPlans() {
  return useQuery({
    queryKey: [KEY, "platform-plans"],
    queryFn: () => unwrap(api.GET("/platform/subscription-plans", { params: { query: { pageSize: 100 } } })),
  });
}

/** The plan edit log, newest first. */
export function usePlatformPlanChanges(page: number) {
  return useQuery({
    queryKey: [KEY, "platform-plan-changes", page],
    queryFn: () => unwrap(api.GET("/platform/subscription-plans/changes", { params: { query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

/** Create or edit a plan; the log and the agencies' plan list refresh. */
export function useSavePlatformPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id?: string; create?: CreatePlanBody; update?: UpdatePlanBody }) => {
      if (input.id && input.update) {
        return unwrap(api.PUT("/platform/subscription-plans/{id}", { params: { path: { id: input.id } }, body: input.update }));
      }
      if (input.create) return unwrap(api.POST("/platform/subscription-plans", { body: input.create }));
      throw new Error("Nothing to save.");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Extend a running trial, or grant free days on an active subscription (platform operator only). */
export function usePlatformPeriodStep() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { agencyId: string; step: "extend-trial" | "grant-comp"; days: number; text: string }) => {
      const params = { path: { agencyId: input.agencyId } };
      if (input.step === "extend-trial") {
        await unwrap(api.POST("/platform/subscriptions/{agencyId}/extend-trial", { params, body: { days: input.days, note: input.text || null } }));
      } else {
        await unwrap(api.POST("/platform/subscriptions/{agencyId}/grant-comp", { params, body: { days: input.days, reason: input.text } }));
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY, "platform"] }),
  });
}
