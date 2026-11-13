// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePlatformAdminChanges, usePlatformAdmins, useSetPlatformAdmin } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.PUT.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("platform admin hooks", () => {
  it("reads the platform agency's Owners", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => usePlatformAdmins(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/platform/admins");
  });

  it("reads one page of changes", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => usePlatformAdminChanges(2), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/platform/admins/changes", { params: { query: { page: 2 } } });
  });

  it("grants with a note and refreshes people and changes", async () => {
    api.PUT.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetPlatformAdmin("u1"), { wrapper });
    result.current.mutate({ platformAdmin: true, note: "Covers billing" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PUT).toHaveBeenCalledWith("/platform/admins/{userId}", { params: { path: { userId: "u1" } }, body: { platformAdmin: true, note: "Covers billing" } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["platform-admins"] });
  });

  it("reports the refusal to revoke the last admin", async () => {
    api.PUT.mockResolvedValue(fail(409, "There must always be at least one platform admin."));
    const { result } = renderHook(() => useSetPlatformAdmin("u1"), { wrapper });
    result.current.mutate({ platformAdmin: false });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("There must always be at least one platform admin.");
  });
});
