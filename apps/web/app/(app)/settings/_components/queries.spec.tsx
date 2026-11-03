// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useSetAppSetting } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

describe("useSetAppSetting", () => {
  it("refreshes the settings list, the company details panel and the raise sheet's page after a save (T-857)", async () => {
    api.PUT.mockResolvedValue({ data: { key: "invoices.gstRatePercent" }, error: undefined, response: { ok: true, status: 200 } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useSetAppSetting(), { wrapper: Wrapper });
    result.current.mutate({ key: "invoices.gstRatePercent", value: "5" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const keys = invalidate.mock.calls.map((call) => call[0]?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([["settings", "app"], ["invoices", "company-settings"], ["invoices", "billable"]]));
  });
});
