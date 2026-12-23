// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSetManagerRemark, useSetReferenceRemark } from "./lineup-remarks";

const api = vi.hoisted(() => ({ PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
beforeEach(() => {
  api.PATCH.mockReset();
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
});

describe("Lineups remarks (T-2515)", () => {
  it.each([
    ["manager", useSetManagerRemark, "/submissions/{id}/manager-remark"],
    ["reference", useSetReferenceRemark, "/submissions/{id}/reference-remark"],
  ] as const)("the %s remark refreshes both Lineups and Joinings", async (_kind, useHook, path) => {
    api.PATCH.mockResolvedValue({ data: {}, error: undefined, response: { ok: true, status: 200 } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useHook(), { wrapper });
    await act(() => result.current.mutateAsync({ id: "sub-1", body: { remark: "Ok" } }));
    expect(api.PATCH).toHaveBeenCalledWith(path, { params: { path: { id: "sub-1" } }, body: { remark: "Ok" } });
    expect(invalidate.mock.calls.map(([filter]) => filter?.queryKey)).toEqual(expect.arrayContaining([["lineups"], ["joinings"]]));
  });

  it("refreshes nothing when the API refuses", async () => {
    api.PATCH.mockResolvedValue({ data: undefined, error: { statusCode: 403, message: "No." }, response: { ok: false, status: 403 } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetManagerRemark(), { wrapper });
    await act(() => expect(result.current.mutateAsync({ id: "sub-1", body: { remark: null } })).rejects.toThrow("No."));
    expect(invalidate).not.toHaveBeenCalled();
  });
});
