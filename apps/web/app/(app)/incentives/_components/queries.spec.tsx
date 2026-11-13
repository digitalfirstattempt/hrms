// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useApproveIncentive,
  useArchiveRule,
  useCreateRule,
  useIncentiveReason,
  useIncentiveRules,
  useIncentives,
  usePayIncentive,
  useRefreshSweep,
  useRuleClientOptions,
  useUpdateRule,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  api.PATCH.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("incentive reads", () => {
  it("lists incentives with the filters it is given", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = renderHook(() => useIncentives({ status: "PENDING", page: 2, pageSize: 25 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/incentives", { params: { query: { status: "PENDING", page: 2, pageSize: 25 } } });
  });

  it("surfaces the API sentence when the list is refused", async () => {
    api.GET.mockResolvedValue(fail(403, "Your role can't read incentives."));
    const { result } = renderHook(() => useIncentives({ page: 1, pageSize: 25 }), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Your role can't read incentives.");
  });

  it("reads one page of rules, and nothing while disabled", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = renderHook(() => useIncentiveRules({ page: 1, pageSize: 25 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/incentive-rules", { params: { query: { page: 1, pageSize: 25 } } });
    api.GET.mockClear();
    renderHook(() => useIncentiveRules({ page: 3, pageSize: 25 }, false), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("searches clients on a small page, leaving the text out when empty", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const typed = renderHook(() => useRuleClientOptions("Acme"), { wrapper });
    await waitFor(() => expect(typed.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/clients", { params: { query: { q: "Acme", pageSize: 8 } } });
    const empty = renderHook(() => useRuleClientOptions(""), { wrapper });
    await waitFor(() => expect(empty.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/clients", { params: { query: { q: undefined, pageSize: 8 } } });
  });
});

describe("incentive writes", () => {
  it("checks for new incentives and refreshes every incentive query", async () => {
    api.POST.mockResolvedValue(ok({ raised: 2, noFee: 0 }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useRefreshSweep(), { wrapper });
    result.current.mutate();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/incentives/refresh");
    expect(spy).toHaveBeenCalledWith({ queryKey: ["incentives"] });
  });

  it("approves an incentive by id", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useApproveIncentive(), { wrapper });
    result.current.mutate("i1");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/incentives/{id}/approve", { params: { path: { id: "i1" } } });
  });

  it.each([
    ["reject", "/incentives/{id}/reject"],
    ["cancel", "/incentives/{id}/cancel"],
    ["reverse", "/incentives/{id}/reverse"],
  ] as const)("sends a %s with its reason to the right endpoint", async (action, path) => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useIncentiveReason(action), { wrapper });
    result.current.mutate({ id: "i1", reason: "Left in week one" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith(path, { params: { path: { id: "i1" } }, body: { reason: "Left in week one" } });
  });

  it("pays an incentive by hand and refreshes", async () => {
    api.POST.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => usePayIncentive(), { wrapper });
    result.current.mutate({ id: "i1", body: { paidOn: "2026-10-12", method: "UPI", reference: null } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/incentives/{id}/pay", { params: { path: { id: "i1" } }, body: { paidOn: "2026-10-12", method: "UPI", reference: null } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["incentives"] });
  });

  it("reports a refused payment (409) and does not refresh", async () => {
    api.POST.mockResolvedValue(fail(409, "Already paid."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => usePayIncentive(), { wrapper });
    result.current.mutate({ id: "i1", body: { paidOn: "2026-10-12", method: "UPI", reference: null } });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Already paid.");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("rule writes", () => {
  it("creates a rule", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useCreateRule(), { wrapper });
    const body = { name: "Bonus", roleScope: "RECRUITER", kind: "PER_JOINING", amountPaise: 500000, activeFrom: "2026-10", clientId: null } as const;
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/incentive-rules", { body });
  });

  it("updates a rule with a patch", async () => {
    api.PATCH.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useUpdateRule(), { wrapper });
    result.current.mutate({ id: "r1", body: { active: false } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PATCH).toHaveBeenCalledWith("/incentive-rules/{id}", { params: { path: { id: "r1" } }, body: { active: false } });
  });

  it("archives a rule", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useArchiveRule(), { wrapper });
    result.current.mutate("r1");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/incentive-rules/{id}/archive", { params: { path: { id: "r1" } } });
  });
});
