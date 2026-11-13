// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AGENCY_ACCESS_KEY, useAgencyAccess } from "./agency-access";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}
function wrapperFor(client: QueryClient) {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return Wrapper;
}
beforeEach(() => {
  vi.resetAllMocks();
});

describe("useAgencyAccess", () => {
  it("reads the agency's access state under its shared key", async () => {
    api.GET.mockResolvedValue(ok({ state: "ACTIVE" }));
    const client = makeClient();
    const { result } = renderHook(() => useAgencyAccess(), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/subscription/access");
    expect(client.getQueryData([...AGENCY_ACCESS_KEY])).toEqual({ state: "ACTIVE" });
  });

  it("surfaces a failed read as an error", async () => {
    api.GET.mockResolvedValue(fail(500, "Down"));
    const { result } = renderHook(() => useAgencyAccess(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toBe("Down");
  });
});
