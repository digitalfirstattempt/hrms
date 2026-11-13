// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePlatformAgencyUsage, usePlatformUsage } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe("platform usage hooks", () => {
  it("lists every agency's usage with search and page", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => usePlatformUsage({ page: 2, q: "deepa" }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/platform/usage", { params: { query: { page: 2, q: "deepa" } } });
  });

  it("reads one agency's analytics, and nothing for an empty id", async () => {
    api.GET.mockResolvedValue(ok({}));
    const { result } = renderHook(() => usePlatformAgencyUsage("a1"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/platform/usage/{agencyId}", { params: { path: { agencyId: "a1" } } });
    api.GET.mockClear();
    renderHook(() => usePlatformAgencyUsage(""), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });
});
