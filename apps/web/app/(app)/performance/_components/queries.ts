import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type LeaderboardRow = components["schemas"]["LeaderboardRow"];
export type MyPerformance = components["schemas"]["MyPerformanceResponse"];
export type TeamRow = components["schemas"]["TeamRow"];
export type Reward = components["schemas"]["RewardResponse"];
export type Recipient = components["schemas"]["RewardRecipient"];
export type LeaderboardParams = NonNullable<operations["PerformanceController_leaderboard"]["parameters"]["query"]>;
export type RewardParams = NonNullable<operations["PerformanceController_listRewards"]["parameters"]["query"]>;

const PERFORMANCE = "performance";

/** One month's leaderboard (`GET /performance/leaderboard`): the recruiters the caller may see, ranked by the API. */
export function useLeaderboard(params: LeaderboardParams, enabled = true) {
  return useQuery({
    queryKey: [PERFORMANCE, "leaderboard", params],
    queryFn: () => unwrap(api.GET("/performance/leaderboard", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Whether team leads have targets, a rank and "my performance" now: the flag every leaderboard page carries (T-431). Not asked for someone who may not view the leaderboard. */
export function useTeamLeadsRanked(seesTeam: boolean) {
  return useLeaderboard({ page: 1, pageSize: 1 }, seesTeam).data?.teamLeadsRanked ?? false;
}

/** A recruiter's (or team lead's) own month and rank (`GET /performance/me`). */
export function useMyPerformance(month: string) {
  return useQuery({
    queryKey: [PERFORMANCE, "me", month],
    queryFn: () => unwrap(api.GET("/performance/me", { params: { query: { month } } })),
    placeholderData: keepPreviousData,
  });
}

/** Sets a recruiter's targets for a month (`PUT /performance/targets`). */
export function useSetTarget() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["SetTargetDto"]) => unwrap(api.PUT("/performance/targets", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PERFORMANCE] }),
  });
}

/** One month's teams of the team leads the caller may see, with progress (`GET /performance/teams`, T-817). */
export function useTeams(params: { month: string; q?: string; page: number; pageSize: number }) {
  return useQuery({
    queryKey: [PERFORMANCE, "teams", params],
    queryFn: () => unwrap(api.GET("/performance/teams", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Sets a team's targets for a month (`PUT /performance/teams/targets`, T-817). */
export function useSetTeamTarget() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["SetTeamTargetDto"]) => unwrap(api.PUT("/performance/teams/targets", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PERFORMANCE] }),
  });
}

/** One page of rewards the caller may read (`GET /performance/rewards`). */
export function useRewards(params: RewardParams) {
  return useQuery({
    queryKey: [PERFORMANCE, "rewards", params],
    queryFn: () => unwrap(api.GET("/performance/rewards", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** The people the caller may give a reward to (`GET /performance/rewards/recipients`), by name. */
export function useRecipients(q: string) {
  return useQuery({
    queryKey: [PERFORMANCE, "recipients", q],
    queryFn: () => unwrap(api.GET("/performance/rewards/recipients", { params: { query: { q: q || undefined, page: 1, pageSize: 6 } } })),
    placeholderData: keepPreviousData,
  });
}

/** Gives a reward (`POST /performance/rewards`). */
export function useGrantReward() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["CreateRewardDto"]) => unwrap(api.POST("/performance/rewards", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PERFORMANCE, "rewards"] }),
  });
}

/** Withdraws a reward (`POST /performance/rewards/:id/withdraw`). */
export function useWithdrawReward() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/performance/rewards/{id}/withdraw", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PERFORMANCE, "rewards"] }),
  });
}

/** The recipient claims the gift of a reward (`POST /performance/rewards/:id/claim`). */
export function useClaimReward() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/performance/rewards/{id}/claim", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PERFORMANCE, "rewards"] }),
  });
}

/** The giver marks the gift handed over (`POST /performance/rewards/:id/hand-over`). */
export function useHandOverReward() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/performance/rewards/{id}/hand-over", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PERFORMANCE, "rewards"] }),
  });
}
