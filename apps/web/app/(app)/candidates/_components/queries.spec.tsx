// @vitest-environment jsdom
import { MAX_PAGE_SIZE } from "@fa/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { STAGE_DEPENDENT_KEYS } from "@/lib/query-keys";
import * as q from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

let client: QueryClient;
let invalidate: ReturnType<typeof vi.spyOn>;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const hook = <T,>(fn: () => T) => renderHook(fn, { wrapper });
type AnyQuery = () => { isSuccess: boolean };
const keys = () => invalidate.mock.calls.map((call: unknown[]) => (call[0] as { queryKey: unknown[] }).queryKey);

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  invalidate = vi.spyOn(client, "invalidateQueries");
});

/** Reads a form body the hook built, whatever the serializer the call carried. */
function formOf(init: { bodySerializer?: () => unknown }): FormData {
  return init.bodySerializer?.() as FormData;
}

describe("read hooks", () => {
  it("useCandidates sends the list filters and keeps the page", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0, page: 2, pageSize: 25 }));
    const params = { q: "Deepa", page: 2, pageSize: 25 };
    const { result } = hook(() => q.useCandidates(params));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/candidates", { params: { query: params } });
    expect(client.getQueryData(["candidates", "list", params])).toBeDefined();
  });

  it("useCandidates throws the API's sentence as an ApiError", async () => {
    api.GET.mockResolvedValue(fail(403, "You can't see candidates."));
    const { result } = hook(() => q.useCandidates({}));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect(result.current.error).toMatchObject({ status: 403, message: "You can't see candidates." });
  });

  it.each([
    ["useCandidate", () => q.useCandidate("c1"), "/candidates/{id}", { params: { path: { id: "c1" } } }],
    ["useCandidateSubmissions", () => q.useCandidateSubmissions("c1"), "/submissions", { params: { query: { candidateId: "c1", pageSize: 5 } } }],
    ["useCandidateNotes", () => q.useCandidateNotes("c1", 2), "/candidates/{candidateId}/notes", { params: { path: { candidateId: "c1" }, query: { page: 2 } } }],
    ["useCandidateHistory", () => q.useCandidateHistory("c1", 3), "/candidates/{candidateId}/history", { params: { path: { candidateId: "c1" }, query: { page: 3 } } }],
    ["useCandidateInterviews", () => q.useCandidateInterviews("c1", 1), "/interviews", { params: { query: { candidateId: "c1", page: 1 } } }],
    ["useOwnerName", () => q.useOwnerName("u1"), "/employees/{id}", { params: { path: { id: "u1" } } }],
    ["useReengagement", () => q.useReengagement({ page: 2 }), "/re-engagement", { params: { query: { page: 2 } } }],
    ["useCandidateContacts", () => q.useCandidateContacts("c1", 4), "/candidates/{candidateId}/contacts", { params: { path: { candidateId: "c1" }, query: { page: 4 } } }],
    ["useCandidateConsent", () => q.useCandidateConsent("c1"), "/candidates/{candidateId}/consent", { params: { path: { candidateId: "c1" } } }],
    ["useCandidatePrivacyRequests", () => q.useCandidatePrivacyRequests("c1"), "/candidates/{candidateId}/privacy-requests", { params: { path: { candidateId: "c1" } } }],
    ["useCandidateMerges", () => q.useCandidateMerges("c1", 2), "/candidates/{candidateId}/merges", { params: { path: { candidateId: "c1" }, query: { page: 2 } } }],
    ["useMergePreview", () => q.useMergePreview("c1", "c2"), "/candidates/{candidateId}/merge-preview", { params: { path: { candidateId: "c1" }, query: { loserId: "c2" } } }],
  ])("%s asks %s", async (_name, useHook, path, init) => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = hook(useHook as AnyQuery);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith(path, init);
  });

  it("useOwnerOptions asks for one full page of staff, with the search text only when typed", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const typed = hook(() => q.useOwnerOptions(true, "Deepa"));
    await waitFor(() => expect(typed.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/employees", { params: { query: { q: "Deepa", pageSize: MAX_PAGE_SIZE } } });
    const blank = hook(() => q.useOwnerOptions(true, ""));
    await waitFor(() => expect(blank.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenLastCalledWith("/employees", { params: { query: { q: undefined, pageSize: MAX_PAGE_SIZE } } });
  });

  it("useOwnerOptions does nothing while disabled (a Recruiter never lists staff)", () => {
    const { result } = hook(() => q.useOwnerOptions(false, ""));
    expect(result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("useOwnerName and useMergePreview wait for an id", () => {
    const owner = hook(() => q.useOwnerName(undefined));
    const preview = hook(() => q.useMergePreview("c1", null));
    expect(owner.result.current.fetchStatus).toBe("idle");
    expect(preview.result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("useImportVendorOptions asks for active vendors in a page of 8 and skips the search when empty", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const typed = hook(() => q.useImportVendorOptions(true, "Deepa"));
    await waitFor(() => expect(typed.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/vendors", { params: { query: { q: "Deepa", status: "ACTIVE", pageSize: 8 } } });
    const blank = hook(() => q.useImportVendorOptions(true, ""));
    await waitFor(() => expect(blank.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenLastCalledWith("/vendors", { params: { query: { q: undefined, status: "ACTIVE", pageSize: 8 } } });
    const off = hook(() => q.useImportVendorOptions(false, ""));
    expect(off.result.current.fetchStatus).toBe("idle");
  });
});

describe("writes", () => {
  async function run<V>(useHook: () => { mutateAsync: (v: V) => Promise<unknown>; error: unknown }, variables: V) {
    const { result } = hook(useHook);
    await act(async () => {
      await result.current.mutateAsync(variables).catch(() => undefined);
    });
    return result;
  }

  it("useCreateCandidate posts the body and refreshes every candidate key", async () => {
    api.POST.mockResolvedValue(ok({ id: "c1" }));
    const body = { name: "Deepa", phone: "9876543210" };
    await run(q.useCreateCandidate, body);
    expect(api.POST).toHaveBeenCalledWith("/candidates", { body });
    expect(keys()).toContainEqual(["candidates"]);
  });

  it("useCreateCandidate keeps a duplicate refusal (409) as an ApiError and refreshes nothing", async () => {
    api.POST.mockResolvedValue(fail(409, "A candidate with this phone number already exists."));
    const result = await run(q.useCreateCandidate, { name: "Deepa", phone: "9876543210" });
    await waitFor(() => expect(result.current.error).toMatchObject({ status: 409, message: "A candidate with this phone number already exists." }));
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("useUpdateCandidate patches by id", async () => {
    api.PATCH.mockResolvedValue(ok({ id: "c1" }));
    await run(q.useUpdateCandidate, { id: "c1", body: { currentCompany: "Deepa Textiles" } });
    expect(api.PATCH).toHaveBeenCalledWith("/candidates/{id}", { params: { path: { id: "c1" } }, body: { currentCompany: "Deepa Textiles" } });
    expect(keys()).toContainEqual(["candidates"]);
  });

  it("useArchiveCandidate posts to the archive route", async () => {
    api.POST.mockResolvedValue(ok({}));
    await run(q.useArchiveCandidate, "c1");
    expect(api.POST).toHaveBeenCalledWith("/candidates/{id}/archive", { params: { path: { id: "c1" } } });
    expect(keys()).toContainEqual(["candidates"]);
  });

  it("useAddCandidateNote and useArchiveCandidateNote refresh only that candidate's notes", async () => {
    api.POST.mockResolvedValue(ok({}));
    await run(q.useAddCandidateNote, { id: "c1", body: "Called, will join." });
    expect(api.POST).toHaveBeenCalledWith("/candidates/{candidateId}/notes", { params: { path: { candidateId: "c1" } }, body: { body: "Called, will join." } });
    expect(keys()).toEqual([["candidates", "notes", "c1"]]);
    invalidate.mockClear();
    await run(q.useArchiveCandidateNote, { id: "c1", noteId: "n1" });
    expect(api.POST).toHaveBeenLastCalledWith("/candidates/{candidateId}/notes/{noteId}/archive", { params: { path: { candidateId: "c1", noteId: "n1" } } });
    expect(keys()).toEqual([["candidates", "notes", "c1"]]);
  });

  it("useCheckDuplicates asks with the typed phone or email and refreshes nothing", async () => {
    api.GET.mockResolvedValue(ok({ phone: null, email: null }));
    await run(q.useCheckDuplicates, { phone: "9876543210" });
    expect(api.GET).toHaveBeenCalledWith("/candidates/duplicates", { params: { query: { phone: "9876543210" } } });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("useUploadResume sends the file as multipart under the field name file", async () => {
    api.PUT.mockResolvedValue(ok({}));
    const file = new File(["%PDF"], "Deepa CV.pdf", { type: "application/pdf" });
    await run(q.useUploadResume, { id: "c1", file });
    const [path, init] = api.PUT.mock.calls[0] as [string, { params: unknown; bodySerializer: () => unknown }];
    expect(path).toBe("/candidates/{id}/resume");
    expect(init.params).toEqual({ path: { id: "c1" } });
    expect(formOf(init).get("file")).toBe(file);
    expect(keys()).toContainEqual(["candidates"]);
  });

  it("useDownloadResume asks for a blob", async () => {
    api.GET.mockResolvedValue(ok(new Blob(["x"])));
    await run(q.useDownloadResume, "c1");
    expect(api.GET).toHaveBeenCalledWith("/candidates/{id}/resume", { params: { path: { id: "c1" } }, parseAs: "blob" });
  });

  it("useLogCandidateContact sends the log without the id and refreshes the contacts and the re-engagement list", async () => {
    api.POST.mockResolvedValue(ok({}));
    await run(q.useLogCandidateContact, { id: "c1", outcome: "REACHED", note: "Call back" } as never);
    expect(api.POST).toHaveBeenCalledWith("/candidates/{candidateId}/contacts", { params: { path: { candidateId: "c1" } }, body: { outcome: "REACHED", note: "Call back" } });
    expect(keys()).toEqual([
      ["candidates", "contacts", "c1"],
      ["candidates", "reengagement"],
    ]);
  });

  it("useReverseCandidateContact sends the reason and refreshes the same lists", async () => {
    api.POST.mockResolvedValue(ok({}));
    await run(q.useReverseCandidateContact, { id: "c1", contactId: "k1", reason: "Logged on the wrong person." });
    expect(api.POST).toHaveBeenCalledWith("/candidates/{candidateId}/contacts/{contactId}/reverse", {
      params: { path: { candidateId: "c1", contactId: "k1" } },
      body: { reason: "Logged on the wrong person." },
    });
    expect(keys()).toEqual([
      ["candidates", "contacts", "c1"],
      ["candidates", "reengagement"],
    ]);
  });

  it("useRecordConsent posts the answer and refreshes the consent summary", async () => {
    api.POST.mockResolvedValue(ok({}));
    await run(q.useRecordConsent, { id: "c1", purpose: "STORE_DATA", given: true } as never);
    expect(api.POST).toHaveBeenCalledWith("/candidates/{candidateId}/consent", { params: { path: { candidateId: "c1" } }, body: { purpose: "STORE_DATA", given: true } });
    expect(keys()).toEqual([["candidates", "consent", "c1"]]);
  });

  it("useLogPrivacyRequest refreshes the candidate's requests and the Owner's queue", async () => {
    api.POST.mockResolvedValue(ok({}));
    await run(q.useLogPrivacyRequest, { id: "c1", kind: "ACCESS" } as never);
    expect(api.POST).toHaveBeenCalledWith("/candidates/{candidateId}/privacy-requests", { params: { path: { candidateId: "c1" } }, body: { kind: "ACCESS" } });
    expect(keys()).toEqual([["candidates", "privacy-requests", "c1"], ["privacy"]]);
  });

  it("useMergeCandidates posts the loser and reason and refreshes candidates and every stage-dependent list", async () => {
    api.POST.mockResolvedValue(ok({}));
    await run(q.useMergeCandidates, { id: "c1", loserId: "c2", reason: "Same person." });
    expect(api.POST).toHaveBeenCalledWith("/candidates/{candidateId}/merge", { params: { path: { candidateId: "c1" } }, body: { loserId: "c2", reason: "Same person." } });
    expect(keys()).toEqual(expect.arrayContaining([...STAGE_DEPENDENT_KEYS.map((k) => [...k]), ["candidates"]]));
  });

  it("useUndoMerge posts the reason and refreshes candidates and stage lists", async () => {
    api.POST.mockResolvedValue(ok({}));
    await run(q.useUndoMerge, { id: "c1", mergeId: "m1", reason: "Wrong pair." });
    expect(api.POST).toHaveBeenCalledWith("/candidates/{candidateId}/merges/{mergeId}/undo", { params: { path: { candidateId: "c1", mergeId: "m1" } }, body: { reason: "Wrong pair." } });
    expect(keys()).toEqual(expect.arrayContaining([...STAGE_DEPENDENT_KEYS.map((k) => [...k]), ["candidates"]]));
  });

  it("useUndoMerge reloads the merge history when the API refuses (already undone)", async () => {
    api.POST.mockResolvedValue(fail(409, "This merge was already undone."));
    const result = await run(q.useUndoMerge, { id: "c1", mergeId: "m1", reason: "Wrong pair." });
    await waitFor(() => expect(result.current.error).toMatchObject({ status: 409, message: "This merge was already undone." }));
    expect(keys()).toEqual([["candidates", "merges"]]);
  });
});

describe("import", () => {
  const file = new File(["name,phone"], "candidates.csv", { type: "text/csv" });
  const result = (over: Record<string, unknown> = {}) => ({ validateOnly: false, imported: 2, valid: 2, submitted: 0, consentRecorded: 0, rejected: [], ...over });

  it("usePreviewCandidateImport posts the file as multipart and refreshes nothing", async () => {
    api.POST.mockResolvedValue(ok({ headers: [] }));
    const { result: r } = hook(() => q.usePreviewCandidateImport());
    await act(async () => {
      await r.current.mutateAsync(file);
    });
    const [path, init] = api.POST.mock.calls[0] as [string, { bodySerializer: () => unknown }];
    expect(path).toBe("/candidates/import/preview");
    expect(formOf(init).get("file")).toBe(file);
    expect(invalidate).not.toHaveBeenCalled();
  });

  async function runImport(input: Partial<q.CandidateImportInput>, response = result()) {
    api.POST.mockResolvedValue(ok(response));
    const { result: r } = hook(() => q.useImportCandidates());
    await act(async () => {
      await r.current.mutateAsync({ file, mapping: { name: "Name", phone: "Phone" }, validateOnly: false, ...input });
    });
    const [path, init] = api.POST.mock.calls[0] as [string, { bodySerializer: () => unknown }];
    expect(path).toBe("/candidates/import");
    return formOf(init);
  }

  it("sends the file, the mapping and validateOnly, and nothing optional by default", async () => {
    const form = await runImport({});
    expect(form.get("file")).toBe(file);
    expect(JSON.parse(String(form.get("mapping")))).toEqual({ name: "Name", phone: "Phone" });
    expect(form.get("validateOnly")).toBe("false");
    for (const key of ["customMapping", "consentSource", "vendorId", "vendorConsent", "requirementId"]) expect(form.has(key)).toBe(false);
  });

  it("leaves out an empty custom mapping", async () => {
    const form = await runImport({ customMapping: {} });
    expect(form.has("customMapping")).toBe(false);
  });

  it("sends the custom mapping, consent source, vendor with its consent, and requirement when chosen", async () => {
    const form = await runImport({ customMapping: { f1: "Shift" }, consentSource: "PHONE_CALL", vendorId: "v1", requirementId: "r1" });
    expect(JSON.parse(String(form.get("customMapping")))).toEqual({ f1: "Shift" });
    expect(form.get("consentSource")).toBe("PHONE_CALL");
    expect(form.get("vendorId")).toBe("v1");
    expect(form.get("vendorConsent")).toBe("true");
    expect(form.get("requirementId")).toBe("r1");
  });

  it("a check only (validateOnly) saves nothing, so nothing is refreshed", async () => {
    const form = await runImport({ validateOnly: true }, result({ validateOnly: true, imported: 0 }));
    expect(form.get("validateOnly")).toBe("true");
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("a real import refreshes the candidates, and the stage lists only when someone was put forward", async () => {
    await runImport({});
    expect(keys()).toEqual([["candidates"]]);
    vi.clearAllMocks();
    await runImport({ requirementId: "r1" }, result({ submitted: 2 }));
    expect(keys()).toEqual(expect.arrayContaining([...STAGE_DEPENDENT_KEYS.map((k) => [...k]), ["candidates"]]));
  });

  it("a failed import is an ApiError with the API's sentence", async () => {
    api.POST.mockResolvedValue(fail(400, "The file has more than 500 candidates."));
    const { result: r } = hook(() => q.useImportCandidates());
    await act(async () => {
      await r.current.mutateAsync({ file, mapping: {}, validateOnly: false }).catch(() => undefined);
    });
    await waitFor(() => expect(r.current.error).toMatchObject({ status: 400, message: "The file has more than 500 candidates." }));
  });
});
