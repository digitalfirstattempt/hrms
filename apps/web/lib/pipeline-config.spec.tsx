// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

import { CUSTOM_STAGES_KEY, PIPELINE_CONFIG_KEY, useCustomStages } from "./pipeline-config";

const wrapper = (client: QueryClient) =>
  function Wrap({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: { items: [{ id: "c1", kind: "SCREENING", label: "HR call", position: 0 }] }, response: { ok: true } });
});

describe("useCustomStages (T-2456a)", () => {
  it("reads every live custom stage under a key inside the pipeline config's", async () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useCustomStages(), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get).toHaveBeenCalledWith("/pipeline-config/custom-stages");
    expect(result.current.data?.items).toHaveLength(1);
    expect(CUSTOM_STAGES_KEY).toEqual(["pipeline-config", "custom-stages"]);
    expect(CUSTOM_STAGES_KEY.slice(0, 1)).toEqual([...PIPELINE_CONFIG_KEY]);
    expect(client.getQueryCache().find({ queryKey: [...CUSTOM_STAGES_KEY], exact: true })).toBeTruthy();
  });
});
