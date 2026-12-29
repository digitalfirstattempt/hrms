// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { useClientCustomFields, useCreateClientCustomField } from "@/components/patterns/client-custom-field-queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const refused = (statusCode: number, message: string) => ({ data: undefined, error: { statusCode, message }, response: { ok: false, status: statusCode } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const body = { label: "Night shifts", type: "TEXT" as const, options: [], required: true };

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("useClientCustomFields", () => {
  it("does not ask the API while it is turned off (no client, or a role that may not read them)", () => {
    renderHook(() => useClientCustomFields("", false), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });
});

describe("useCreateClientCustomField (T-2460)", () => {
  it("posts to the client and refreshes its list, the requirements and the requirement picker", async () => {
    const saved = { id: "f9", ...body, position: 0 };
    api.POST.mockResolvedValue(ok(saved));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCreateClientCustomField("c1"), { wrapper });
    await act(() => result.current.mutateAsync(body));
    expect(api.POST).toHaveBeenCalledWith("/clients/{clientId}/custom-submission-fields", { params: { path: { clientId: "c1" } }, body });
    const keys = spy.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual([["clients", "c1", "custom-submission-fields"], ["requirements"], ["requirement-picker"]]);
  });

  it("refreshes nothing when the API refuses (a Manager outside the client's scope gets 404)", async () => {
    api.POST.mockResolvedValue(refused(404, "Client not found."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCreateClientCustomField("c1"), { wrapper });
    act(() => result.current.mutate(body));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as ApiError).status).toBe(404);
    expect(spy).not.toHaveBeenCalled();
  });
});
