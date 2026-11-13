// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAnnouncements, useArchiveAnnouncement, usePostAnnouncement, useVoteAnnouncement } from "./queries";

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

describe("announcement hooks", () => {
  it("lists announcements with the search and page it is given", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = renderHook(() => useAnnouncements({ q: "diwali", page: 2, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/announcements", { params: { query: { q: "diwali", page: 2, pageSize: 20 } } });
  });

  it("posts an announcement and refreshes the list", async () => {
    api.POST.mockResolvedValue(ok({ id: "a1" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => usePostAnnouncement(), { wrapper });
    result.current.mutate({ title: "Office closed", body: "Friday" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/announcements", { body: { title: "Office closed", body: "Friday" } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["announcements"] });
  });

  it("votes in a poll by option", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useVoteAnnouncement(), { wrapper });
    result.current.mutate({ id: "a1", optionId: "o2" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/announcements/{id}/vote", { params: { path: { id: "a1" } }, body: { optionId: "o2" } });
  });

  it("reports a second vote as a 409 and does not refresh", async () => {
    api.POST.mockResolvedValue(fail(409, "You already voted."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useVoteAnnouncement(), { wrapper });
    result.current.mutate({ id: "a1", optionId: "o2" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("You already voted.");
    expect(spy).not.toHaveBeenCalled();
  });

  it("archives an announcement by id", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useArchiveAnnouncement(), { wrapper });
    result.current.mutate("a1");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/announcements/{id}/archive", { params: { path: { id: "a1" } } });
  });
});
