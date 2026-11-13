// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as q from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown = {}) => Promise.resolve({ data, error: undefined, response: { ok: true, status: 200 } });

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, Wrapper };
}

async function load<A extends unknown[]>(hook: (...args: A) => { isSuccess: boolean }, ...args: A) {
  const { client, Wrapper } = wrapper();
  const view = renderHook(() => hook(...args), { wrapper: Wrapper });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  return client;
}

async function run<V>(hook: () => { mutateAsync: (input: V) => Promise<unknown> }, input: V, seed: unknown[][] = []) {
  const { client, Wrapper } = wrapper();
  for (const key of seed) client.setQueryData(key, { items: [] });
  const view = renderHook(() => hook(), { wrapper: Wrapper });
  await act(async () => {
    await view.result.current.mutateAsync(input);
  });
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const method of [api.GET, api.POST, api.PATCH, api.PUT, api.DELETE]) method.mockReturnValue(ok());
});

describe("subscription reads", () => {
  it("asks for the subscription, usage, plans and one page of history", async () => {
    await load(q.useSubscription);
    expect(api.GET).toHaveBeenLastCalledWith("/subscription");
    await load(q.useSubscriptionUsage);
    expect(api.GET).toHaveBeenLastCalledWith("/subscription/usage");
    await load(q.useSubscriptionPlans);
    expect(api.GET).toHaveBeenLastCalledWith("/subscription/plans");
    await load(q.useSubscriptionChanges, 2);
    expect(api.GET).toHaveBeenLastCalledWith("/subscription/changes", { params: { query: { page: 2 } } });
  });
});

describe("subscription writes", () => {
  it("replaces the cached subscription with the answer and refreshes usage, access and history", async () => {
    api.POST.mockReturnValue(ok({ status: "ACTIVE" }));
    const client = await run(q.useSubscribe, { planId: "p1", interval: "MONTHLY" } as never, [["subscription", "usage"], ["subscription", "changes", 1], ["agency-access"]]);
    expect(api.POST).toHaveBeenCalledWith("/subscription/subscribe", { body: { planId: "p1", interval: "MONTHLY" } });
    expect(client.getQueryData(["subscription", "current"])).toEqual({ status: "ACTIVE" });
    expect(client.getQueryState(["subscription", "usage"])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["subscription", "changes", 1])?.isInvalidated).toBe(true);
  });

  it("posts change, cancel, resume and renew to their own routes", async () => {
    await run(q.useChangePlan, { planId: "p2", interval: "YEARLY" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/subscription/change", { body: { planId: "p2", interval: "YEARLY" } });
    await run(q.useCancelSubscription, undefined);
    expect(api.POST).toHaveBeenLastCalledWith("/subscription/cancel");
    await run(q.useResumeSubscription, undefined);
    expect(api.POST).toHaveBeenLastCalledWith("/subscription/resume");
    await run(q.useRenewSubscription, undefined);
    expect(api.POST).toHaveBeenLastCalledWith("/subscription/renew");
  });
});

describe("platform subscription queries", () => {
  it("lists agencies and drops an empty search", async () => {
    await load(q.usePlatformSubscriptions, 1, "");
    expect(api.GET).toHaveBeenLastCalledWith("/platform/subscriptions", { params: { query: { page: 1, q: undefined } } });
    await load(q.usePlatformSubscriptions, 2, "deepa");
    expect(api.GET).toHaveBeenLastCalledWith("/platform/subscriptions", { params: { query: { page: 2, q: "deepa" } } });
  });

  it("suspends with a reason and reactivates with an optional note", async () => {
    const client = await run(q.usePlatformAccessStep, { agencyId: "a1", step: "suspend", text: "Unpaid" }, [["subscription", "platform", 1, ""]]);
    expect(api.POST).toHaveBeenLastCalledWith("/platform/subscriptions/{agencyId}/suspend", { params: { path: { agencyId: "a1" } }, body: { reason: "Unpaid" } });
    expect(client.getQueryState(["subscription", "platform", 1, ""])?.isInvalidated).toBe(true);
    await run(q.usePlatformAccessStep, { agencyId: "a1", step: "reactivate", text: "" });
    expect(api.POST).toHaveBeenLastCalledWith("/platform/subscriptions/{agencyId}/reactivate", { params: { path: { agencyId: "a1" } }, body: { note: null } });
    await run(q.usePlatformAccessStep, { agencyId: "a1", step: "reactivate", text: "Paid" });
    expect(api.POST).toHaveBeenLastCalledWith("/platform/subscriptions/{agencyId}/reactivate", { params: { path: { agencyId: "a1" } }, body: { note: "Paid" } });
  });

  it("extends a trial with a null note when blank, and grants free days with a reason", async () => {
    await run(q.usePlatformPeriodStep, { agencyId: "a1", step: "extend-trial", days: 7, text: "" });
    expect(api.POST).toHaveBeenLastCalledWith("/platform/subscriptions/{agencyId}/extend-trial", { params: { path: { agencyId: "a1" } }, body: { days: 7, note: null } });
    await run(q.usePlatformPeriodStep, { agencyId: "a1", step: "grant-comp", days: 30, text: "Goodwill" });
    expect(api.POST).toHaveBeenLastCalledWith("/platform/subscriptions/{agencyId}/grant-comp", { params: { path: { agencyId: "a1" } }, body: { days: 30, reason: "Goodwill" } });
  });

  it("reads the plan catalogue (one page of 100) and its edit log", async () => {
    await load(q.usePlatformPlans);
    expect(api.GET).toHaveBeenLastCalledWith("/platform/subscription-plans", { params: { query: { pageSize: 100 } } });
    await load(q.usePlatformPlanChanges, 3);
    expect(api.GET).toHaveBeenLastCalledWith("/platform/subscription-plans/changes", { params: { query: { page: 3 } } });
  });

  it("creates a plan, edits one by id, and refuses an empty save", async () => {
    await run(q.useSavePlatformPlan, { create: { name: "Growth" } } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/platform/subscription-plans", { body: { name: "Growth" } });
    await run(q.useSavePlatformPlan, { id: "p1", update: { name: "Growth 2" } } as never);
    expect(api.PUT).toHaveBeenLastCalledWith("/platform/subscription-plans/{id}", { params: { path: { id: "p1" } }, body: { name: "Growth 2" } });
    const { Wrapper } = wrapper();
    const view = renderHook(() => q.useSavePlatformPlan(), { wrapper: Wrapper });
    await act(async () => {
      await view.result.current.mutateAsync({}).catch(() => undefined);
    });
    await waitFor(() => expect(view.result.current.error?.message).toBe("Nothing to save."));
  });
});
