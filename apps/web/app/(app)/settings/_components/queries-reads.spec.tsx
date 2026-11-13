// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useAppSettings, useProfile } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => Promise.resolve({ data, error: undefined, response: { ok: true, status: 200 } });

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, Wrapper };
}

describe("settings reads", () => {
  it("loads every registered setting under the settings slug", async () => {
    api.GET.mockReturnValue(ok([{ key: "invoices.numberPrefix", value: "FA" }]));
    const { client, Wrapper } = wrapper();
    const { result } = renderHook(() => useAppSettings(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/settings/app");
    expect(client.getQueryCache().getAll().map((q) => q.queryKey)).toEqual([["settings", "app"]]);
  });

  it("loads the person's own directory record under the employees slug so an edit elsewhere refreshes it", async () => {
    api.GET.mockReturnValue(ok({ id: "u1", name: "Deepa Recruiter" }));
    const { client, Wrapper } = wrapper();
    const { result } = renderHook(() => useProfile("u1"), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/employees/{id}", { params: { path: { id: "u1" } } });
    expect(client.getQueryCache().getAll().map((q) => q.queryKey)).toEqual([["employees", "profile", "u1"]]);
  });
});
