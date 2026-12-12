// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

import { useArchiveCustomStage, useCreateCustomStage, useRenameCustomStage, useReorderCustomStages } from "./pipeline-config-queries";

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const STAGE = { id: "c1", kind: "SCREENING", label: "HR call", position: 0 };

function setup<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(hook, { wrapper: Wrapper });
  const keys = () => invalidate.mock.calls.map((call) => call[0]?.queryKey);
  return { result, keys };
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
});

describe("custom stage writes (T-2456a)", () => {
  it("create posts kind and label and refreshes the list only", async () => {
    api.POST.mockResolvedValue(ok(STAGE));
    const { result, keys } = setup(() => useCreateCustomStage());
    result.current.mutate({ kind: "SCREENING", label: "HR call" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/pipeline-config/custom-stages", { body: { kind: "SCREENING", label: "HR call" } });
    expect(keys()).toEqual([["pipeline-config", "custom-stages"]]);
  });

  it("rename patches the label and refreshes the list and the board", async () => {
    api.PATCH.mockResolvedValue(ok(STAGE));
    const { result, keys } = setup(() => useRenameCustomStage());
    result.current.mutate({ id: "c1", label: "HR round" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PATCH).toHaveBeenCalledWith("/pipeline-config/custom-stages/{id}", { params: { path: { id: "c1" } }, body: { label: "HR round" } });
    expect(keys()).toEqual(expect.arrayContaining([["pipeline-config", "custom-stages"], ["candidates", "pipeline"]]));
  });

  it("reorder posts the kind's ids and refreshes the list", async () => {
    api.POST.mockResolvedValue(ok({ items: [STAGE] }));
    const { result, keys } = setup(() => useReorderCustomStages());
    result.current.mutate({ kind: "SCREENING", ids: ["c2", "c1"] });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/pipeline-config/custom-stages/reorder", { body: { kind: "SCREENING", ids: ["c2", "c1"] } });
    expect(keys()).toEqual([["pipeline-config", "custom-stages"]]);
  });

  it("archive posts to the stage and refreshes the list and the board", async () => {
    api.POST.mockResolvedValue(ok(STAGE));
    const { result, keys } = setup(() => useArchiveCustomStage());
    result.current.mutate("c1");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/pipeline-config/custom-stages/{id}/archive", { params: { path: { id: "c1" } } });
    expect(keys()).toEqual(expect.arrayContaining([["pipeline-config", "custom-stages"], ["candidates", "pipeline"]]));
  });

  it("a refused archive (409 in use) refreshes nothing and carries the API's sentence", async () => {
    api.POST.mockResolvedValue({
      data: undefined,
      error: { statusCode: 409, code: "CUSTOM_STAGE_IN_USE", message: "2 candidates are in HR call. Move them out first." },
      response: { ok: false, status: 409 },
    });
    const { result, keys } = setup(() => useArchiveCustomStage());
    result.current.mutate("c1");
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toContain("Move them out first.");
    expect(keys()).toEqual([]);
  });
});
