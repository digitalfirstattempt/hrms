// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE, STAGES } from "@fa/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  OFFER_EMAILS_SHOWN,
  useAskStageChange,
  useCandidateOptions,
  useCreateOfferLetter,
  useCreateSubmission,
  useDownloadOfferLetter,
  useEmailOfferLetter,
  useMoveSubmission,
  useOfferLetterEmails,
  useOfferLetters,
  useStageChanges,
  useStageColumn,
  useSubmission,
  type OfferLetter,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const ok = (data: unknown) => Promise.resolve({ data, error: undefined, response: { ok: true, status: 200 } });
const failed = (status: number, message: string) => Promise.resolve({ data: undefined, error: { message }, response: { ok: false, status } });

let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  saveBlob.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: DEFAULT_PAGE_SIZE, ...over });

describe("useStageColumn", () => {
  it("asks for page 1 of one stage with the search and candidate filter", async () => {
    api.GET.mockReturnValue(ok(page([{ id: "s1" }])));
    const { result } = renderHook(() => useStageColumn(STAGES[0], "deepa", "c1"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/submissions", {
      params: { query: { stage: STAGES[0], q: "deepa", candidateId: "c1", page: 1, pageSize: DEFAULT_PAGE_SIZE } },
    });
    expect(result.current.hasNextPage).toBe(false);
  });

  it("offers the next page while rows remain and fetches it with page 2", async () => {
    api.GET
      .mockReturnValueOnce(ok(page([{ id: "s1" }], { total: DEFAULT_PAGE_SIZE + 5 })))
      .mockReturnValueOnce(ok(page([{ id: "s2" }], { page: 2, total: DEFAULT_PAGE_SIZE + 5 })));
    const { result } = renderHook(() => useStageColumn(STAGES[1], undefined, undefined), { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(api.GET).toHaveBeenLastCalledWith("/submissions", {
      params: { query: { stage: STAGES[1], q: undefined, candidateId: undefined, page: 2, pageSize: DEFAULT_PAGE_SIZE } },
    });
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
  });

  it("surfaces an ApiError for a refused read", async () => {
    api.GET.mockReturnValue(failed(403, "No access"));
    const { result } = renderHook(() => useStageColumn(STAGES[0], undefined, undefined), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect(result.current.error).toMatchObject({ status: 403, message: "No access" });
  });
});

describe("single reads", () => {
  it("reads one submission by id", async () => {
    api.GET.mockReturnValue(ok({ id: "s1" }));
    const { result } = renderHook(() => useSubmission("s1"), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ id: "s1" }));
    expect(api.GET).toHaveBeenCalledWith("/submissions/{id}", { params: { path: { id: "s1" } } });
  });

  it("reads a page of the stage log", async () => {
    api.GET.mockReturnValue(ok(page([])));
    const { result } = renderHook(() => useStageChanges("s1", 3), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/submissions/{id}/stage-changes", { params: { path: { id: "s1" }, query: { page: 3, pageSize: DEFAULT_PAGE_SIZE } } });
  });

  it("searches candidates with a small page, and sends no q when the box is empty", async () => {
    api.GET.mockReturnValue(ok(page([])));
    const typed = renderHook(() => useCandidateOptions("dee"), { wrapper });
    await waitFor(() => expect(typed.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/candidates", { params: { query: { q: "dee", pageSize: 8 } } });
    const empty = renderHook(() => useCandidateOptions(""), { wrapper });
    await waitFor(() => expect(empty.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenLastCalledWith("/candidates", { params: { query: { q: undefined, pageSize: 8 } } });
  });

  it("reads a page of offer letter versions", async () => {
    api.GET.mockReturnValue(ok(page([])));
    const { result } = renderHook(() => useOfferLetters("s1", 2), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/offer-letters", { params: { query: { submissionId: "s1", page: 2, pageSize: DEFAULT_PAGE_SIZE } } });
  });

  it("reads the mail attempts only once enabled", async () => {
    api.GET.mockReturnValue(ok(page([])));
    const lazy = renderHook(() => useOfferLetterEmails("l1", false), { wrapper });
    expect(lazy.result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
    const live = renderHook(() => useOfferLetterEmails("l1", true), { wrapper });
    await waitFor(() => expect(live.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/offer-letters/{id}/emails", { params: { path: { id: "l1" }, query: { page: 1, pageSize: OFFER_EMAILS_SHOWN } } });
  });
});

describe("board writes", () => {
  it("moves a submission with the body and refreshes the board and dependent lists", async () => {
    api.POST.mockReturnValue(ok({ id: "s1" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useMoveSubmission(), { wrapper });
    const body = { stage: STAGES[2], note: "Good fit", rejectionReasonId: null };
    await act(async () => {
      await result.current.mutateAsync({ id: "s1", body });
    });
    expect(api.POST).toHaveBeenCalledWith("/submissions/{id}/move", { params: { path: { id: "s1" } }, body });
    const keys = spy.mock.calls.map(([filter]) => filter?.queryKey);
    expect(keys).toContainEqual(["candidates", "pipeline"]);
    expect(keys).toContainEqual(["joinings"]);
  });

  it("still refreshes the board when a move is refused", async () => {
    api.POST.mockReturnValue(failed(409, "Already moved"));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useMoveSubmission(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "s1", body: { stage: STAGES[2] } }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.error).toMatchObject({ status: 409, message: "Already moved" }));
    expect(spy.mock.calls.map(([filter]) => filter?.queryKey)).toContainEqual(["candidates", "pipeline"]);
  });

  it("asks for a stage change and refreshes the whole candidates module", async () => {
    api.POST.mockReturnValue(ok({ id: "r1" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useAskStageChange(), { wrapper });
    const body = { submissionId: "s1", stage: "SELECTED" as const, note: null, rejectionReasonId: null };
    await act(async () => {
      await result.current.mutateAsync(body);
    });
    expect(api.POST).toHaveBeenCalledWith("/stage-change-requests", { body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates"] });
  });

  it("creates a submission and refreshes the board only on success", async () => {
    api.POST.mockReturnValueOnce(failed(400, "Pick a requirement"));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCreateSubmission(), { wrapper });
    const body = { candidateId: "c1", requirementId: "q1", answers: [] };
    await act(async () => {
      await result.current.mutateAsync(body).catch(() => undefined);
    });
    expect(spy).not.toHaveBeenCalled();
    api.POST.mockReturnValueOnce(ok({ id: "s1" }));
    await act(async () => {
      await result.current.mutateAsync(body);
    });
    expect(api.POST).toHaveBeenLastCalledWith("/submissions", { body });
    expect(spy.mock.calls.map(([filter]) => filter?.queryKey)).toContainEqual(["candidates", "pipeline"]);
  });
});

describe("offer letter writes", () => {
  const letter = { id: "l1", version: 2, candidateName: "Deepa Kumar" } as OfferLetter;

  it("saves a version and refreshes the letter list", async () => {
    api.POST.mockReturnValue(ok({ id: "l2" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCreateOfferLetter(), { wrapper });
    const body = { submissionId: "s1", joiningDate: "2026-12-01", designation: "Analyst", annualCtcPaise: 60000000, body: null };
    await act(async () => {
      await result.current.mutateAsync(body);
    });
    expect(api.POST).toHaveBeenCalledWith("/offer-letters", { body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates", "pipeline", "offer-letters"] });
  });

  it("downloads the PDF as a blob and saves it under the letter's file name", async () => {
    const blob = new Blob(["pdf"]);
    api.GET.mockReturnValue(ok(blob));
    const { result } = renderHook(() => useDownloadOfferLetter(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(letter);
    });
    expect(api.GET).toHaveBeenCalledWith("/offer-letters/{id}/pdf", { params: { path: { id: "l1" } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(blob, "offer-letter-deepa-kumar-v2.pdf");
  });

  it("does not save anything when the PDF cannot be fetched", async () => {
    api.GET.mockReturnValue(failed(404, "Gone"));
    const { result } = renderHook(() => useDownloadOfferLetter(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(letter).catch(() => undefined);
    });
    expect(saveBlob).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.error).toMatchObject({ status: 404 }));
  });

  it("emails a version and reloads that letter's history, also after a refusal", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    api.POST.mockReturnValueOnce(ok({ id: "m1" }));
    const { result } = renderHook(() => useEmailOfferLetter(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(letter);
    });
    expect(api.POST).toHaveBeenCalledWith("/offer-letters/{id}/email", { params: { path: { id: "l1" } } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates", "pipeline", "offer-letter-emails", "l1"] });
    spy.mockClear();
    api.POST.mockReturnValueOnce(failed(409, "No email on file"));
    await act(async () => {
      await result.current.mutateAsync(letter).catch(() => undefined);
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates", "pipeline", "offer-letter-emails", "l1"] });
  });
});
