import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
