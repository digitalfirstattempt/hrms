// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUsageAnalytics } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe("useUsageAnalytics", () => {
  it("reads the agency's own analytics", async () => {
    api.GET.mockResolvedValue({ data: { plan: "Pro" }, error: undefined, response: { ok: true, status: 200 } });
    const { result } = renderHook(() => useUsageAnalytics(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/usage-analytics");
  });

  it("reports the API's sentence on a refusal", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { message: "Owners only." }, response: { ok: false, status: 403 } });
    const { result } = renderHook(() => useUsageAnalytics(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Owners only.");
  });
});
