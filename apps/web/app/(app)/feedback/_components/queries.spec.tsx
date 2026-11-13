// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFeedback, useReviewFeedback, useSendFeedback } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("feedback hooks", () => {
  it("lists feedback with the filters it is given", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useFeedback({ status: "PENDING", q: "deepa", page: 1, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/feedback", { params: { query: { status: "PENDING", q: "deepa", page: 1, pageSize: 20 } } });
  });

  it("sends today's update and refreshes the list", async () => {
    api.POST.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSendFeedback(), { wrapper });
    result.current.mutate({ body: "10 calls" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/feedback", { body: { body: "10 calls" } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["feedback"] });
  });

  it("reports a second update on one day as a 409", async () => {
    api.POST.mockResolvedValue(fail(409, "You already sent feedback today."));
    const { result } = renderHook(() => useSendFeedback(), { wrapper });
    result.current.mutate({ body: "again" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("You already sent feedback today.");
  });

  it("reviews with a reply by id", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useReviewFeedback(), { wrapper });
    result.current.mutate({ id: "f1", body: { reply: "Good" } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/feedback/{id}/review", { params: { path: { id: "f1" } }, body: { reply: "Good" } });
  });
});
