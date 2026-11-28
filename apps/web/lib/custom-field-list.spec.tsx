// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

import { useCandidateFields } from "./candidate-fields";
import { useCustomFields } from "./custom-field-list";

const wrapper = (client: QueryClient) =>
  function Wrap({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: { items: [], total: 0, page: 1, pageSize: 30 }, response: { ok: true } });
});

describe("useCustomFields", () => {
  it("asks for one page of the entity's fields under a per-entity key", async () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useCustomFields("CLIENT"), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get).toHaveBeenCalledWith("/custom-fields", { params: { query: { entity: "CLIENT", page: 1, pageSize: 30 } } });
    expect(client.getQueryCache().find({ queryKey: ["custom-fields", "CLIENT", "list"] })).toBeTruthy();
  });

  it("does not fetch when disabled", () => {
    renderHook(() => useCustomFields("VENDOR", false), { wrapper: wrapper(new QueryClient()) });
    expect(get).not.toHaveBeenCalled();
  });

  it("useCandidateFields is the CANDIDATE list", async () => {
    const client = new QueryClient();
    renderHook(() => useCandidateFields(), { wrapper: wrapper(client) });
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(get.mock.calls[0][1].params.query.entity).toBe("CANDIDATE");
  });
});
