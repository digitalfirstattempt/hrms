// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useSetAppSetting } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

describe("useSetAppSetting", () => {
  it("makes every cached screen read again after a save, so a page already opened shows the new setting (T-2507)", async () => {
    api.PUT.mockResolvedValue({ data: { key: "sla.shortlistHours" }, error: undefined, response: { ok: true, status: 200 } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const keys = [["settings", "app"], ["invoices", "company-settings"], ["invoices", "billable"], ["interviews"], ["sla", "clocks"]];
    for (const key of keys) client.setQueryData(key, {});
    const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useSetAppSetting(), { wrapper: Wrapper });
    result.current.mutate({ key: "sla.shortlistHours", value: 700 });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated, key.join("/")).toBe(true);
  });
});
