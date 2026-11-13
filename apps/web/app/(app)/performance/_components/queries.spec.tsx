// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useClaimReward,
  useGrantReward,
  useHandOverReward,
  useLeaderboard,
  useMyPerformance,
  useRecipients,
  useRewards,
  useSetTarget,
  useSetTeamTarget,
  useTeamLeadsRanked,
  useTeams,
  useWithdrawReward,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  api.PUT.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("performance reads", () => {
  it("reads the leaderboard with its filters", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useLeaderboard({ role: "RECRUITER", month: "2026-10", sort: "score", page: 1, pageSize: 25 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/performance/leaderboard", { params: { query: { role: "RECRUITER", month: "2026-10", sort: "score", page: 1, pageSize: 25 } } });
  });

  it("tells whether team leads are ranked, and is false until the answer arrives", async () => {
    api.GET.mockResolvedValue(ok({ items: [], teamLeadsRanked: true }));
    const { result } = renderHook(() => useTeamLeadsRanked(), { wrapper });
    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/performance/leaderboard", { params: { query: { page: 1, pageSize: 1 } } });
  });

  it("reads my month", async () => {
    api.GET.mockResolvedValue(ok({ score: 4 }));
    const { result } = renderHook(() => useMyPerformance("2026-10"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/performance/me", { params: { query: { month: "2026-10" } } });
  });

  it("reads teams, rewards and recipients", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const teams = renderHook(() => useTeams({ month: "2026-10", page: 1, pageSize: 25 }), { wrapper });
    const rewards = renderHook(() => useRewards({ month: "2026-10", page: 2, pageSize: 25 }), { wrapper });
    const someone = renderHook(() => useRecipients("dee"), { wrapper });
    const nobody = renderHook(() => useRecipients(""), { wrapper });
    await waitFor(() => expect(teams.result.current.isSuccess && rewards.result.current.isSuccess && someone.result.current.isSuccess && nobody.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/performance/teams", { params: { query: { month: "2026-10", page: 1, pageSize: 25 } } });
    expect(api.GET).toHaveBeenCalledWith("/performance/rewards", { params: { query: { month: "2026-10", page: 2, pageSize: 25 } } });
    expect(api.GET).toHaveBeenCalledWith("/performance/rewards/recipients", { params: { query: { q: "dee", page: 1, pageSize: 6 } } });
    expect(api.GET).toHaveBeenCalledWith("/performance/rewards/recipients", { params: { query: { q: undefined, page: 1, pageSize: 6 } } });
  });

  it("reports a refused read", async () => {
    api.GET.mockResolvedValue(fail(403, "Not for your role."));
    const { result } = renderHook(() => useMyPerformance("2026-10"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Not for your role.");
  });
});

describe("target writes", () => {
  it("sets a recruiter's targets and refreshes performance", async () => {
    api.PUT.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetTarget(), { wrapper });
    const body = { userId: "u1", month: "2026-10", submissionsTarget: 20, joiningsTarget: 4, dailySubmissionsTarget: 2, dailyJoiningsTarget: 1 };
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PUT).toHaveBeenCalledWith("/performance/targets", { body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["performance"] });
  });

  it("sets a team's targets", async () => {
    api.PUT.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useSetTeamTarget(), { wrapper });
    result.current.mutate({ teamLeadId: "t1", month: "2026-10", submissionsTarget: 50, joiningsTarget: 10 });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PUT).toHaveBeenCalledWith("/performance/teams/targets", { body: { teamLeadId: "t1", month: "2026-10", submissionsTarget: 50, joiningsTarget: 10 } });
  });

  it("reports a refused target (422) and does not refresh", async () => {
    api.PUT.mockResolvedValue(fail(422, "Target is too large."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetTarget(), { wrapper });
    result.current.mutate({ userId: "u1", month: "2026-10", submissionsTarget: 9999, joiningsTarget: 0, dailySubmissionsTarget: 0, dailyJoiningsTarget: 0 });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Target is too large.");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("reward writes", () => {
  it("gives a reward and refreshes the rewards", async () => {
    api.POST.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useGrantReward(), { wrapper });
    const body = { recipientId: "u1", month: "2026-10", title: "Top recruiter", note: null, gift: null };
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/performance/rewards", { body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["performance", "rewards"] });
  });

  it.each([
    ["withdraw", useWithdrawReward, "/performance/rewards/{id}/withdraw"],
    ["claim", useClaimReward, "/performance/rewards/{id}/claim"],
    ["hand over", useHandOverReward, "/performance/rewards/{id}/hand-over"],
  ] as const)("sends %s to its own endpoint", async (_name, hook, path) => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => hook(), { wrapper });
    result.current.mutate("w1");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith(path, { params: { path: { id: "w1" } } });
  });
});
