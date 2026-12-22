// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

import { useStageColumn } from "./queries";

const wrapper = (client: QueryClient) =>
  function Wrap({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: { items: [], total: 0, page: 1, pageSize: DEFAULT_PAGE_SIZE }, response: { ok: true } });
});

describe("useStageColumn (T-2456a)", () => {
  it("asks for one column of a stage, `none` for its base column, under a per-column key", async () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useStageColumn("SCREENING", "none", "dee", undefined, "TELEPHONIC_DONE", "STAFF"), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get).toHaveBeenCalledWith("/submissions", {
      params: { query: { stage: "SCREENING", customStageId: "none", q: "dee", candidateId: undefined, status: "TELEPHONIC_DONE", origin: "STAFF", page: 1, pageSize: DEFAULT_PAGE_SIZE } },
    });
    expect(client.getQueryCache().findAll({ queryKey: ["candidates", "pipeline", "column", "SCREENING", "none"] })).toHaveLength(1);
  });

  it("a custom column asks for its own id and keeps its own cache entry", async () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useStageColumn("SCREENING", "c3", undefined, undefined), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get.mock.calls[0][1].params.query).toMatchObject({ stage: "SCREENING", customStageId: "c3" });
    expect(client.getQueryCache().findAll({ queryKey: ["candidates", "pipeline", "column", "SCREENING", "c3"] })).toHaveLength(1);
    expect(client.getQueryCache().findAll({ queryKey: ["candidates", "pipeline", "column", "SCREENING", "none"] })).toHaveLength(0);
  });

  it("asks for the board's own scope when only vendor rows are shown, not the Partner tab's wider one (T-2508)", async () => {
    const { result } = renderHook(() => useStageColumn("SCREENING", "none", undefined, undefined, undefined, "VENDOR"), { wrapper: wrapper(new QueryClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get.mock.calls[0][1].params.query).toMatchObject({ origin: "VENDOR", pipeline: true });
  });
});
