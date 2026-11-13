// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  useArchiveLead,
  useAssignLeads,
  useConvertLead,
  useCreateLead,
  useImportLeads,
  useLead,
  useLeadChannels,
  useLeads,
  useUpdateLead,
  type Lead,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => Promise.resolve({ data, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => Promise.resolve({ error: { message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const lead = (id: string) => ({ id }) as unknown as Lead;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("lead reads", () => {
  it("lists a page of leads with the params it was given", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 1, pageSize: 20 }));
    const params = { page: 1, pageSize: 20, q: "deepa", status: "OPEN" } as const;
    const { result } = renderHook(() => useLeads(params as never), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/leads", { params: { query: params } });
  });

  it("reads the channel counts over a window", async () => {
    api.GET.mockReturnValue(ok({ rows: [] }));
    const params = { from: "2026-11-01", to: "2026-11-13" };
    const { result } = renderHook(() => useLeadChannels(params as never), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/leads/channels", { params: { query: params } });
  });

  it("reads one lead and throws the API sentence on a 404", async () => {
    api.GET.mockReturnValue(fail(404, "Lead not found."));
    const { result } = renderHook(() => useLead("l1"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/leads/{id}", { params: { path: { id: "l1" } } });
    expect((result.current.error as ApiError).status).toBe(404);
  });
});

describe("lead writes", () => {
  it("creates, updates and archives a lead, refreshing the leads keys", async () => {
    api.POST.mockReturnValue(ok({}));
    api.PATCH.mockReturnValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const create = renderHook(() => useCreateLead(), { wrapper });
    await act(() => create.result.current.mutateAsync({ name: "Deepa Lead", phone: "9876543210" } as never));
    expect(api.POST).toHaveBeenCalledWith("/leads", { body: { name: "Deepa Lead", phone: "9876543210" } });
    const update = renderHook(() => useUpdateLead(), { wrapper });
    await act(() => update.result.current.mutateAsync({ id: "l1", body: { name: "Deepa Two" } as never }));
    expect(api.PATCH).toHaveBeenCalledWith("/leads/{id}", { params: { path: { id: "l1" } }, body: { name: "Deepa Two" } });
    const archive = renderHook(() => useArchiveLead(), { wrapper });
    await act(() => archive.result.current.mutateAsync("l1"));
    expect(api.POST).toHaveBeenCalledWith("/leads/{id}/archive", { params: { path: { id: "l1" } } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["leads"] });
  });

  it("converting a lead refreshes the candidates too", async () => {
    api.POST.mockReturnValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useConvertLead(), { wrapper });
    await act(() => result.current.mutateAsync("l1"));
    expect(api.POST).toHaveBeenCalledWith("/leads/{id}/convert", { params: { path: { id: "l1" } } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates"] });
  });

  it("assigns each lead to the requirement, naming a refused one and still refreshing", async () => {
    api.POST.mockReturnValueOnce(ok({ id: "l1" })).mockReturnValueOnce(fail(409, "Phone is taken."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useAssignLeads(), { wrapper });
    let outcome: { assigned: unknown[]; refused: { message: string }[] } | undefined;
    await act(async () => {
      outcome = await result.current.mutateAsync({ leads: [lead("l1"), lead("l2")], requirementId: "r1" });
    });
    expect(api.POST).toHaveBeenCalledWith("/leads/{id}/assign", { params: { path: { id: "l1" } }, body: { requirementId: "r1" } });
    expect(outcome?.assigned).toHaveLength(1);
    expect(outcome?.refused[0]?.message).toBe("Phone is taken.");
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates"] }));
  });

  it("sends the CSV as a multipart form with the file field", async () => {
    api.POST.mockReturnValue(ok({ created: 1 }));
    const { result } = renderHook(() => useImportLeads(), { wrapper });
    const file = new File(["name,phone\nDeepa,9876543210"], "leads.csv", { type: "text/csv" });
    await act(() => result.current.mutateAsync(file));
    const options = api.POST.mock.calls[0]![1] as { bodySerializer: () => FormData };
    expect(api.POST.mock.calls[0]![0]).toBe("/leads/import");
    const form = options.bodySerializer();
    expect(form).toBeInstanceOf(FormData);
    expect((form.get("file") as File).name).toBe("leads.csv");
  });
});
