// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@fa/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  PICKER_SIZE,
  useArchivePrescreenQuestion,
  useArchiveRequirement,
  useAssign,
  useAssignablePeople,
  useAssignmentChanges,
  useClientName,
  useClientOptions,
  useCreatePrescreenQuestion,
  useCreateRequirement,
  useJobVisibility,
  useRequirement,
  useRequirementApproval,
  useRequirementChanges,
  useRequirementPipeline,
  useRequirements,
  useRequirementVendorResponses,
  useSetVendorPublication,
  useStaffName,
  useUnassign,
  useUpdatePrescreenQuestion,
  useUpdateRequirement,
  useVacancyInventory,
  useVendorOptions,
  useVisibilityOverride,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => Promise.resolve({ data, response: { ok: true, status: 200 } });
const failed = (status: number, message: string) => Promise.resolve({ error: { message }, response: { ok: false, status } });

let client: QueryClient;
let invalidate: ReturnType<typeof vi.spyOn>;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  invalidate = vi.spyOn(client, "invalidateQueries");
  for (const fn of Object.values(api)) fn.mockReset();
});
afterEach(cleanup);

const read = async <T,>(hook: () => T & { isSuccess: boolean }) => {
  const view = renderHook(hook, { wrapper });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  return view;
};

describe("requirement reads", () => {
  it("lists requirements with the filters as the query", async () => {
    api.GET.mockReturnValue(ok({ items: [] }));
    await read(() => useRequirements({ q: "deepa", page: 2, pageSize: 25 }));
    expect(api.GET).toHaveBeenCalledWith("/requirements", { params: { query: { q: "deepa", page: 2, pageSize: 25 } } });
  });

  it("surfaces the API's sentence for a 403", async () => {
    api.GET.mockReturnValue(failed(403, "No access."));
    const view = renderHook(() => useRequirements({}), { wrapper });
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(view.result.current.error).toBeInstanceOf(ApiError);
    expect((view.result.current.error as ApiError).status).toBe(403);
    expect((view.result.current.error as ApiError).messages).toEqual(["No access."]);
  });

  it("reads the inventory by page", async () => {
    api.GET.mockReturnValue(ok({}));
    await read(() => useVacancyInventory(3));
    expect(api.GET).toHaveBeenCalledWith("/requirements/inventory", { params: { query: { page: 3, pageSize: DEFAULT_PAGE_SIZE } } });
  });

  it("reads one requirement by id", async () => {
    api.GET.mockReturnValue(ok({ id: "r1" }));
    await read(() => useRequirement("r1"));
    expect(api.GET).toHaveBeenCalledWith("/requirements/{id}", { params: { path: { id: "r1" } } });
  });

  it("reads the pipeline of one stage, and of all stages with no stage", async () => {
    api.GET.mockReturnValue(ok({}));
    await read(() => useRequirementPipeline("r1", "SCREENING", 2));
    expect(api.GET).toHaveBeenCalledWith("/requirements/{id}/pipeline", {
      params: { path: { id: "r1" }, query: { stage: "SCREENING", page: 2, pageSize: DEFAULT_PAGE_SIZE } },
    });
    await read(() => useRequirementPipeline("r1", undefined, 1));
    expect(client.getQueryCache().find({ queryKey: ["requirements", "pipeline", "r1", "all", 1] })).toBeDefined();
  });

  it("reads the edit log and the assignment trail by page", async () => {
    api.GET.mockReturnValue(ok({}));
    await read(() => useRequirementChanges("r1", 2));
    expect(api.GET).toHaveBeenCalledWith("/requirements/{id}/changes", { params: { path: { id: "r1" }, query: { page: 2 } } });
    await read(() => useAssignmentChanges("r1", 3));
    expect(api.GET).toHaveBeenCalledWith("/requirements/{id}/assignment-changes", { params: { path: { id: "r1" }, query: { page: 3 } } });
  });

  it("searches clients, leaving out an empty search", async () => {
    api.GET.mockReturnValue(ok({ items: [] }));
    await read(() => useClientOptions(true, "", { status: "ACTIVE", pageSize: PICKER_SIZE }));
    expect(api.GET).toHaveBeenCalledWith("/clients", { params: { query: { q: undefined, status: "ACTIVE", pageSize: PICKER_SIZE } } });
    await read(() => useClientOptions(true, "tex"));
    expect(api.GET).toHaveBeenCalledWith("/clients", { params: { query: { q: "tex", status: undefined, pageSize: MAX_PAGE_SIZE } } });
  });

  it("does not call the API when the client search is off (a recruiter)", () => {
    renderHook(() => useClientOptions(false, ""), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("looks a client or a person up by id, and not at all without an id", async () => {
    api.GET.mockReturnValue(ok({ id: "x" }));
    await read(() => useClientName("c1"));
    expect(api.GET).toHaveBeenCalledWith("/clients/{id}", { params: { path: { id: "c1" } } });
    await read(() => useStaffName("u1"));
    expect(api.GET).toHaveBeenCalledWith("/employees/{id}", { params: { path: { id: "u1" } } });
    api.GET.mockClear();
    renderHook(() => useClientName(undefined), { wrapper });
    renderHook(() => useStaffName(undefined), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("reads vendor responses with the filter and the page size", async () => {
    api.GET.mockReturnValue(ok({}));
    await read(() => useRequirementVendorResponses("r1", "ACCEPTED" as never, 1));
    expect(api.GET).toHaveBeenCalledWith("/requirements/{id}/vendor-responses", {
      params: { path: { id: "r1" }, query: { response: "ACCEPTED", page: 1, pageSize: DEFAULT_PAGE_SIZE } },
    });
    await read(() => useRequirementVendorResponses("r1", undefined, 1));
    expect(client.getQueryCache().find({ queryKey: ["requirements", "vendor-responses", "r1", "all", 1] })).toBeDefined();
  });

  it("reads who sees a job only when enabled", async () => {
    api.GET.mockReturnValue(ok({}));
    renderHook(() => useJobVisibility("r1", 1, false), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
    await read(() => useJobVisibility("r1", 2, true));
    expect(api.GET).toHaveBeenCalledWith("/requirements/{id}/vendor-visibility", {
      params: { path: { id: "r1" }, query: { page: 2, pageSize: DEFAULT_PAGE_SIZE } },
    });
  });

  it("searches active vendors one small page at a time", async () => {
    api.GET.mockReturnValue(ok({}));
    await read(() => useVendorOptions(true, ""));
    expect(api.GET).toHaveBeenCalledWith("/vendors", { params: { query: { q: undefined, status: "ACTIVE", pageSize: PICKER_SIZE } } });
  });
});

describe("useAssignablePeople", () => {
  const staff = (id: string, role: "TL" | "RECRUITER", reportsTo: string | null) => ({ id, name: `Deepa ${id}`, role, reportsTo: reportsTo && { id: reportsTo } });
  const serve = (tls: unknown[], recruiters: unknown[], tlTotal = tls.length, recTotal = recruiters.length) =>
    api.GET.mockImplementation((_path: string, init: { params: { query: { role: string; q?: string } } }) =>
      ok(init.params.query.role === "TL" ? { items: tls, total: tlTotal } : { items: recruiters, total: recTotal }),
    );

  it("narrows to the people an Owner may assign, with no truncation", async () => {
    serve([staff("t1", "TL", "m1")], [staff("r1", "RECRUITER", "t1")]);
    const view = renderHook(() => useAssignablePeople({ id: "o", role: "BOSS" }, true, ""), { wrapper });
    await waitFor(() => expect(view.result.current.people).toBeDefined());
    expect(view.result.current.people?.map((p) => p.id)).toEqual(["t1", "r1"]);
    expect(view.result.current.truncated).toBe(false);
    expect(api.GET).toHaveBeenCalledWith("/employees", { params: { query: { role: "TL", q: undefined, pageSize: MAX_PAGE_SIZE } } });
  });

  it("says truncated when a role has more matches than one page", async () => {
    serve([], [staff("r1", "RECRUITER", null)], 0, 500);
    const view = renderHook(() => useAssignablePeople({ id: "o", role: "BOSS" }, true, ""), { wrapper });
    await waitFor(() => expect(view.result.current.people).toBeDefined());
    expect(view.result.current.truncated).toBe(true);
  });

  it("loads the unfiltered team leads too while a Manager searches, to resolve their line", async () => {
    api.GET.mockImplementation((_path: string, init: { params: { query: { role: string; q?: string } } }) => {
      const { role, q } = init.params.query;
      if (role === "TL" && q === undefined) return ok({ items: [staff("t1", "TL", "m1")], total: 1 });
      if (role === "TL") return ok({ items: [], total: 0 });
      return ok({ items: [staff("r1", "RECRUITER", "t1")], total: 1 });
    });
    const view = renderHook(() => useAssignablePeople({ id: "m1", role: "MANAGER" }, true, "dee"), { wrapper });
    await waitFor(() => expect(view.result.current.people).toBeDefined());
    expect(view.result.current.people?.map((p) => p.id)).toEqual(["r1"]);
  });

  it("is still loading (people undefined) until every needed list is in, and calls nothing when disabled", () => {
    serve([], []);
    const view = renderHook(() => useAssignablePeople({ id: "o", role: "BOSS" }, false, ""), { wrapper });
    expect(view.result.current.people).toBeUndefined();
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("returns the load error", async () => {
    api.GET.mockReturnValue(failed(403, "No staff."));
    const view = renderHook(() => useAssignablePeople({ id: "o", role: "BOSS" }, true, ""), { wrapper });
    await waitFor(() => expect(view.result.current.error).toBeTruthy());
    expect(view.result.current.people).toBeUndefined();
  });
});

describe("requirement writes", () => {
  const run = async <V,>(hook: () => { mutateAsync: (v: V) => Promise<unknown> }, value: V) => {
    const view = renderHook(hook, { wrapper });
    await act(() => view.result.current.mutateAsync(value));
  };
  const refreshed = () => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["requirements"] });

  it("creates a requirement and refreshes every requirements key", async () => {
    api.POST.mockReturnValue(ok({ id: "r1" }));
    await run(useCreateRequirement, { clientId: "c1", title: "Support" } as never);
    expect(api.POST).toHaveBeenCalledWith("/requirements", { body: { clientId: "c1", title: "Support" } });
    refreshed();
  });

  it("does not refresh when the create is refused (409)", async () => {
    api.POST.mockReturnValue(failed(409, "Duplicate."));
    const view = renderHook(() => useCreateRequirement(), { wrapper });
    await act(async () => {
      await expect(view.result.current.mutateAsync({} as never)).rejects.toBeInstanceOf(ApiError);
    });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("updates, archives, publishes", async () => {
    api.PATCH.mockReturnValue(ok({}));
    await run(useUpdateRequirement, { id: "r1", body: { title: "New" } } as never);
    expect(api.PATCH).toHaveBeenCalledWith("/requirements/{id}", { params: { path: { id: "r1" } }, body: { title: "New" } });
    api.POST.mockReturnValue(ok({}));
    await run(useArchiveRequirement, "r1");
    expect(api.POST).toHaveBeenCalledWith("/requirements/{id}/archive", { params: { path: { id: "r1" } } });
    await run(() => useSetVendorPublication("r1"), true);
    expect(api.POST).toHaveBeenCalledWith("/requirements/{id}/vendor-publication", { params: { path: { id: "r1" } }, body: { published: true } });
    expect(invalidate).toHaveBeenCalledTimes(3);
  });

  it("sends each approval step to its own route", async () => {
    api.POST.mockReturnValue(ok({}));
    const params = { params: { path: { id: "r1" } } };
    await run(() => useRequirementApproval("r1"), { action: "submit-for-approval" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/requirements/{id}/submit-for-approval", params);
    await run(() => useRequirementApproval("r1"), { action: "approve" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/requirements/{id}/approve", params);
    await run(() => useRequirementApproval("r1"), { action: "reject", reason: "Fee too low" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/requirements/{id}/reject", { ...params, body: { reason: "Fee too low" } });
    refreshed();
  });

  it("assigns and unassigns a person", async () => {
    api.POST.mockReturnValue(ok({}));
    api.DELETE.mockReturnValue(ok({}));
    await run(() => useAssign("r1"), "u1");
    expect(api.POST).toHaveBeenCalledWith("/requirements/{id}/assignments", { params: { path: { id: "r1" } }, body: { userId: "u1" } });
    await run(() => useUnassign("r1"), "u1");
    expect(api.DELETE).toHaveBeenCalledWith("/requirements/{id}/assignments/{userId}", { params: { path: { id: "r1", userId: "u1" } } });
    refreshed();
  });

  it("adds, edits and archives a pre-screening question", async () => {
    api.POST.mockReturnValue(ok({}));
    api.PATCH.mockReturnValue(ok({}));
    await run(() => useCreatePrescreenQuestion("r1"), { question: "Own a bike?" } as never);
    expect(api.POST).toHaveBeenCalledWith("/requirements/{requirementId}/prescreen-questions", {
      params: { path: { requirementId: "r1" } },
      body: { question: "Own a bike?" },
    });
    await run(() => useUpdatePrescreenQuestion("r1"), { id: "q1", body: { question: "Own a car?" } } as never);
    expect(api.PATCH).toHaveBeenCalledWith("/requirements/{requirementId}/prescreen-questions/{id}", {
      params: { path: { requirementId: "r1", id: "q1" } },
      body: { question: "Own a car?" },
    });
    await run(() => useArchivePrescreenQuestion("r1"), "q1");
    expect(api.POST).toHaveBeenLastCalledWith("/requirements/{requirementId}/prescreen-questions/{id}/archive", {
      params: { path: { requirementId: "r1", id: "q1" } },
    });
    refreshed();
  });

  it("sets and clears a visibility override, refreshing only that job's visibility", async () => {
    api.PUT.mockReturnValue(ok({}));
    api.POST.mockReturnValue(ok({}));
    const view = renderHook(() => useVisibilityOverride("r1"), { wrapper });
    await act(() => view.result.current.set.mutateAsync({ vendorId: "v1", reason: "Key vendor" } as never));
    expect(api.PUT).toHaveBeenCalledWith("/requirements/{id}/vendor-visibility", {
      params: { path: { id: "r1" } },
      body: { vendorId: "v1", reason: "Key vendor" },
    });
    await act(() => view.result.current.clear.mutateAsync({ reason: "Done" }));
    expect(api.POST).toHaveBeenCalledWith("/requirements/{id}/vendor-visibility/clear", { params: { path: { id: "r1" } }, body: { reason: "Done" } });
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["requirements", "visibility", "r1"] });
  });
});
