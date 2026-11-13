// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import * as hooks from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

let client: QueryClient;
let invalidate: ReturnType<typeof vi.spyOn>;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const ok = (data: unknown = {}) => ({ data, response: { ok: true, status: 200 } });
const keys = (): unknown[][] => (invalidate.mock.calls as unknown[][]).map((c) => (c[0] as { queryKey: unknown[] }).queryKey);

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  invalidate = vi.spyOn(client, "invalidateQueries");
  vi.clearAllMocks();
  api.GET.mockResolvedValue(ok({ items: [] }));
  api.POST.mockResolvedValue(ok({}));
  api.PATCH.mockResolvedValue(ok({}));
});
afterEach(cleanup);

const read = async <T,>(use: () => { isSuccess: boolean; data: T | undefined }) => {
  const { result } = renderHook(use, { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return result;
};

describe("employee reads", () => {
  it("lists the directory with its filters", async () => {
    await read(() => hooks.useEmployees({ q: "deepa", page: 2, pageSize: 25 }));
    expect(api.GET).toHaveBeenCalledWith("/employees", { params: { query: { q: "deepa", page: 2, pageSize: 25 } } });
  });

  it("loads the org tree", async () => {
    await read(() => hooks.useOrgTree());
    expect(api.GET).toHaveBeenCalledWith("/employees/org-tree");
  });

  it("loads the salary rule only when enabled", async () => {
    const off = renderHook(() => hooks.useSalaryRule(false), { wrapper });
    expect(off.result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
    await read(() => hooks.useSalaryRule(true));
    expect(api.GET).toHaveBeenCalledWith("/employees/salary-rule");
  });

  it("reads a person's change log page", async () => {
    await read(() => hooks.useEmployeeChanges("e1", 3));
    expect(api.GET).toHaveBeenCalledWith("/employees/{id}/changes", { params: { path: { id: "e1" }, query: { page: 3 } } });
  });

  it("reads documents, identity and assets for a person", async () => {
    await read(() => hooks.useEmployeeDocuments("e1", 1, 10));
    expect(api.GET).toHaveBeenLastCalledWith("/employees/{id}/documents", { params: { path: { id: "e1" }, query: { page: 1, pageSize: 10 } } });
    await read(() => hooks.useEmployeeIdentity("e1"));
    expect(api.GET).toHaveBeenLastCalledWith("/employees/{id}/identity", { params: { path: { id: "e1" } } });
    await read(() => hooks.useEmployeeAssets("e1", 2, 10));
    expect(api.GET).toHaveBeenLastCalledWith("/employees/{id}/assets", { params: { path: { id: "e1" }, query: { page: 2, pageSize: 10 } } });
  });

  it("searches the asset stock, leaving an empty search out", async () => {
    await read(() => hooks.useAvailableAssets("LAP"));
    expect(api.GET).toHaveBeenLastCalledWith("/assets", { params: { query: { available: true, q: "LAP", pageSize: hooks.ASSET_PICKER_SIZE } } });
    await read(() => hooks.useAvailableAssets(""));
    expect(api.GET).toHaveBeenLastCalledWith("/assets", { params: { query: { available: true, q: undefined, pageSize: hooks.ASSET_PICKER_SIZE } } });
  });

  it("reads deployments, clients and agreements for the deployment form", async () => {
    await read(() => hooks.useEmployeeDeployments("e1", 1, 5));
    expect(api.GET).toHaveBeenLastCalledWith("/deployments", { params: { query: { userId: "e1", page: 1, pageSize: 5 } } });
    await read(() => hooks.useDeploymentClients("Deepa"));
    expect(api.GET).toHaveBeenLastCalledWith("/clients", { params: { query: { q: "Deepa", pageSize: hooks.ASSET_PICKER_SIZE } } });
    await read(() => hooks.useDeploymentClients(""));
    expect(api.GET).toHaveBeenLastCalledWith("/clients", { params: { query: { q: undefined, pageSize: hooks.ASSET_PICKER_SIZE } } });
    const none = renderHook(() => hooks.useDeploymentAgreements(null), { wrapper });
    expect(none.result.current.fetchStatus).toBe("idle");
    await read(() => hooks.useDeploymentAgreements("c1"));
    expect(api.GET).toHaveBeenLastCalledWith("/clients/{clientId}/agreements", { params: { path: { clientId: "c1" }, query: { page: 1 } } });
  });

  it("reads a deployment's events, impact and settlement only when enabled", async () => {
    const off = renderHook(() => hooks.useDeploymentEvents("d1", false), { wrapper });
    expect(off.result.current.fetchStatus).toBe("idle");
    await read(() => hooks.useDeploymentEvents("d1", true));
    expect(api.GET).toHaveBeenLastCalledWith("/deployments/{id}/events", { params: { path: { id: "d1" }, query: { page: 1, pageSize: 20 } } });
    await read(() => hooks.useContractImpact("d1", true));
    expect(api.GET).toHaveBeenLastCalledWith("/deployments/{id}/contract-impact", { params: { path: { id: "d1" } } });
    await read(() => hooks.useSettlement("d1", true));
    expect(api.GET).toHaveBeenLastCalledWith("/deployments/{id}/settlement", { params: { path: { id: "d1" } } });
  });

  it("turns a failed read into an ApiError with the API's sentence", async () => {
    api.GET.mockResolvedValue({ error: { message: "No access to this person." }, response: { ok: false, status: 403 } });
    const { result } = renderHook(() => hooks.useEmployeeIdentity("e1"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect((result.current.error as ApiError).status).toBe(403);
    expect(result.current.error?.message).toBe("No access to this person.");
  });
});

describe("employee writes", () => {
  const run = async <V,>(use: () => { mutateAsync: (v: V) => Promise<unknown> }, vars: V) => {
    const { result } = renderHook(use, { wrapper });
    await act(async () => {
      await result.current.mutateAsync(vars);
    });
    return result;
  };

  it("creates an employee and refreshes the employees and the staff option lists", async () => {
    await run(hooks.useCreateEmployee, { name: "Deepa New" } as never);
    expect(api.POST).toHaveBeenCalledWith("/employees", { body: { name: "Deepa New" } });
    expect(keys()).toContainEqual(["employees"]);
    expect(keys()).toContainEqual(["requirements", "staff"]);
  });

  it("edits an employee and refreshes the same keys", async () => {
    await run(hooks.useUpdateEmployee, { id: "e1", body: { reportsToId: "t2" } } as never);
    expect(api.PATCH).toHaveBeenCalledWith("/employees/{id}", { params: { path: { id: "e1" } }, body: { reportsToId: "t2" } });
    expect(keys()).toContainEqual(["employees"]);
    expect(keys()).toContainEqual(["clients", "managers"]);
  });

  it("sets the salary, basic wage and notice period in paise and days", async () => {
    await run(hooks.useSetSalary, { id: "e1", salaryPaise: 3500050, basicSalaryPaise: 1750000, noticePeriodDays: 30 });
    expect(api.PATCH).toHaveBeenCalledWith("/employees/{id}/salary", { params: { path: { id: "e1" } }, body: { salaryPaise: 3500050, basicSalaryPaise: 1750000, noticePeriodDays: 30 } });
    expect(keys()).toContainEqual(["employees"]);
  });

  it("sets the record scope and branch", async () => {
    await run(hooks.useSetRecordAccess, { id: "e1", recordScope: "BRANCH", branch: "Pune" } as never);
    expect(api.PATCH).toHaveBeenCalledWith("/employees/{id}/record-access", { params: { path: { id: "e1" } }, body: { recordScope: "BRANCH", branch: "Pune" } });
  });

  it("uploads a document as multipart and refreshes that person's documents", async () => {
    const file = new File(["x"], "offer.pdf", { type: "application/pdf" });
    await run(hooks.useUploadEmployeeDocument, { employeeId: "e1", file });
    const [path, init] = api.POST.mock.calls[0];
    expect(path).toBe("/employees/{id}/documents");
    const form = init.bodySerializer() as FormData;
    expect((form.get("file") as File).name).toBe("offer.pdf");
    expect(keys()).toContainEqual(["employees", "documents", "e1"]);
  });

  it("downloads a document as a blob and archives one", async () => {
    await run(hooks.useDownloadEmployeeDocument, { employeeId: "e1", documentId: "d1" });
    expect(api.GET).toHaveBeenCalledWith("/employees/{id}/documents/{documentId}", { params: { path: { id: "e1", documentId: "d1" } }, parseAs: "blob" });
    await run(hooks.useArchiveEmployeeDocument, { employeeId: "e1", documentId: "d1" });
    expect(api.POST).toHaveBeenCalledWith("/employees/{id}/documents/{documentId}/archive", { params: { path: { id: "e1", documentId: "d1" } } });
    expect(keys()).toContainEqual(["employees", "documents", "e1"]);
  });

  it("saves identity into the cache without refetching and reveals a secret without caching it", async () => {
    await run(hooks.useUpdateEmployeeIdentity, { employeeId: "e1", body: { pan: "ABCDE1234F" } } as never);
    expect(api.PATCH).toHaveBeenCalledWith("/employees/{id}/identity", { params: { path: { id: "e1" } }, body: { pan: "ABCDE1234F" } });
    expect(client.getQueryData(["employees", "identity", "e1"])).toEqual({});
    await run(hooks.useRevealIdentity, { employeeId: "e1", field: "PAN" } as never);
    expect(api.POST).toHaveBeenCalledWith("/employees/{id}/identity/reveal", { params: { path: { id: "e1" } }, body: { field: "PAN" } });
  });

  it("creates an asset and refreshes the stock", async () => {
    await run(hooks.useCreateAsset, { type: "LAPTOP", tag: "LAP-1", serial: "", notes: "" } as never);
    expect(api.POST).toHaveBeenCalledWith("/assets", { body: { type: "LAPTOP", tag: "LAP-1", serial: "", notes: "" } });
    expect(keys()).toContainEqual(["employees", "asset-stock"]);
  });

  it("assigns and takes back an asset, refreshing the person's assets and the stock", async () => {
    await run(hooks.useAssignAsset, { employeeId: "e1", assetId: "as1", fromDate: "2026-03-01" });
    expect(api.POST).toHaveBeenLastCalledWith("/employees/{id}/assets", { params: { path: { id: "e1" } }, body: { assetId: "as1", fromDate: "2026-03-01" } });
    expect(keys()).toContainEqual(["employees", "assets", "e1"]);
    invalidate.mockClear();
    await run(hooks.useTakeBackAsset, { employeeId: "e1", assignmentId: "a1", returnedOn: "2026-03-10" });
    expect(api.POST).toHaveBeenLastCalledWith("/employees/{id}/assets/{assignmentId}/return", { params: { path: { id: "e1", assignmentId: "a1" } }, body: { returnedOn: "2026-03-10" } });
    expect(keys()).toContainEqual(["employees", "asset-stock"]);
  });

  it("creates and edits a deployment, refreshing the deployments", async () => {
    await run(hooks.useCreateDeployment, { clientId: "c1" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/deployments", { body: { clientId: "c1" } });
    await run(hooks.useUpdateDeployment, { id: "d1", body: { status: "ON_HOLD" } } as never);
    expect(api.PATCH).toHaveBeenLastCalledWith("/deployments/{id}", { params: { path: { id: "d1" } }, body: { status: "ON_HOLD" } });
    expect(keys()).toContainEqual(["employees", "deployments"]);
  });

  it("runs every lifecycle write and refreshes all employees keys", async () => {
    await run(hooks.useConfirmJoining, "d1");
    expect(api.POST).toHaveBeenLastCalledWith("/deployments/{id}/confirm-joining", { params: { path: { id: "d1" } }, body: {} });
    await run(hooks.useTransferDeployment, { id: "d1", body: { clientId: "c2" } } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/deployments/{id}/transfer", { params: { path: { id: "d1" } }, body: { clientId: "c2" } });
    await run(hooks.useExitDeployment, { id: "d1", body: { reason: "RESIGNED" } } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/deployments/{id}/exit", { params: { path: { id: "d1" } }, body: { reason: "RESIGNED" } });
    await run(hooks.useCalculateSettlement, "d1");
    expect(api.POST).toHaveBeenLastCalledWith("/deployments/{id}/settlement/calculate", { params: { path: { id: "d1" } } });
    await run(hooks.useApproveSettlement, "d1");
    expect(api.POST).toHaveBeenLastCalledWith("/deployments/{id}/settlement/approve", { params: { path: { id: "d1" } } });
    expect(keys().filter((k: unknown[]) => k.length === 1 && k[0] === "employees").length).toBe(5);
  });

  it("throws the API's sentence for a refused write", async () => {
    api.POST.mockResolvedValue({ error: { message: "That asset is already held." }, response: { ok: false, status: 409 } });
    const { result } = renderHook(() => hooks.useAssignAsset(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ employeeId: "e1", assetId: "as1" })).rejects.toThrow("That asset is already held.");
    });
  });
});
