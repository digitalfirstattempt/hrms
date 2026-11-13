// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePlatformDashboard } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe("usePlatformDashboard", () => {
  it("reads the overview when enabled", async () => {
    api.GET.mockResolvedValue({ data: { agencies: {} }, error: undefined, response: { ok: true, status: 200 } });
    const { result } = renderHook(() => usePlatformDashboard(true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/platform-dashboard");
  });

  it("does not ask when disabled", () => {
    renderHook(() => usePlatformDashboard(false), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("reports a 403 as the API's sentence", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { message: "Platform owners only." }, response: { ok: false, status: 403 } });
    const { result } = renderHook(() => usePlatformDashboard(true), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Platform owners only.");
  });
});
