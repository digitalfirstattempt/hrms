import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type DailyCountMonth = components["schemas"]["DailyCountMonthResponse"];
export type PersonDailyCounts = components["schemas"]["PersonDailyCountsResponse"];
export type DailyCountDay = components["schemas"]["DailyCountDay"];
export type DailyCountValues = components["schemas"]["DailyCountValues"];

const KEY = "daily-counts";

/** The caller's own logged days and totals for a month (`GET /daily-counts/me`, T-796). */
export function useMyDailyCounts(month: string) {
  return useQuery({
    queryKey: [KEY, "me", month],
    queryFn: () => unwrap(api.GET("/daily-counts/me", { params: { query: { month } } })),
    placeholderData: keepPreviousData,
  });
}

/** One person's logged month for someone who sees them (`GET /daily-counts/people/:userId`); only runs while `userId` is set. */
export function usePersonDailyCounts(userId: string | null, month: string) {
  return useQuery({
    queryKey: [KEY, "person", userId, month],
    queryFn: () => unwrap(api.GET("/daily-counts/people/{userId}", { params: { path: { userId: userId ?? "" }, query: { month } } })),
    enabled: userId !== null,
  });
}

/** Both writes change what the leaderboard totals show. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([queryClient.invalidateQueries({ queryKey: [KEY] }), queryClient.invalidateQueries({ queryKey: ["performance", "leaderboard"] })]);
}

/** Saves the caller's counts for one day (`PUT /daily-counts/me`). */
export function useSaveMyDay() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: components["schemas"]["SaveDailyCountDto"]) => unwrap(api.PUT("/daily-counts/me", { body })),
    onSuccess: refresh,
  });
}

/** The Owner's correction of someone's day with a reason (`PUT /daily-counts`). */
export function useCorrectDay() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: components["schemas"]["CorrectDailyCountDto"]) => unwrap(api.PUT("/daily-counts", { body })),
    onSuccess: refresh,
  });
}

/** A form number input's text as a count; empty is 0. The input's min, max and step catch the rest. */
export function countFromInput(text: FormDataEntryValue | null) {
  const value = String(text ?? "").trim();
  return value === "" ? 0 : Number(value);
}
