// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSetPostInterviewStatus } from "./queries";

const api = vi.hoisted(() => ({ POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.POST.mockReset();
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
});

describe("useSetPostInterviewStatus", () => {
  it("refreshes every page that shows the submission (T-2504, T-2507)", async () => {
    api.POST.mockResolvedValue({ data: {}, error: undefined, response: { ok: true, status: 200 } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetPostInterviewStatus(), { wrapper });
    await act(() => result.current.mutateAsync({ id: "sub-1", body: { status: "HR_SELECT" } }));
    expect(invalidate.mock.calls.map(([filter]) => filter?.queryKey)).toEqual(expect.arrayContaining([["lineups"], ["interviews"], ["candidates"], ["requirements"], ["joinings"]]));
  });

  it("refreshes nothing when the API refuses", async () => {
    api.POST.mockResolvedValue({ data: undefined, error: { statusCode: 409, message: "No." }, response: { ok: false, status: 409 } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetPostInterviewStatus(), { wrapper });
    await act(() => expect(result.current.mutateAsync({ id: "sub-1", body: { status: "HR_SELECT" } })).rejects.toThrow("No."));
    expect(invalidate).not.toHaveBeenCalled();
  });
});
