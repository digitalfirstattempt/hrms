// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  NotPutForward,
  PICKER_SIZE,
  ResumeNotUploaded,
  useAssignedRequirements,
  useCreateSeat,
  useDownloadAllJds,
  useDownloadDocRequestFile,
  useDownloadJd,
  useDownloadPayoutAgreement,
  useDownloadTicketEvidence,
  useHasAssignedRequirements,
  useMarkBroadcastSeen,
  useMarkJobOpenNoticeSeen,
  usePortalBroadcasts,
  usePortalDocRequests,
  usePortalJobOpenNotices,
  usePortalPayouts,
  usePortalProfile,
  usePortalTickets,
  usePortalVerification,
  usePutForward,
  useRaiseTicket,
  useRequirementChoices,
  useResetSeatPassword,
  useRespondToRequirement,
  useSeats,
  useSetSeatCap,
  useSetSeatDisabled,
  useSubmissionLimits,
  useSubmissions,
  useSubmitCandidate,
  useUploadDocRequestFile,
  useUploadResume,
  useUploadTicketEvidence,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

function setup<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(hook, { wrapper: Wrapper }) };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("portal list hooks", () => {
  it.each([
    ["useSubmissions", () => useSubmissions({ page: 2, pageSize: 20 }), "/vendor-portal/submissions", { params: { query: { page: 2, pageSize: 20 } } }],
    ["useSubmissionLimits", () => useSubmissionLimits(), "/vendor-portal/submissions/limits", undefined],
    ["usePortalPayouts", () => usePortalPayouts({ page: 1, pageSize: 10 }), "/vendor-portal/payouts", { params: { query: { page: 1, pageSize: 10 } } }],
    ["useAssignedRequirements", () => useAssignedRequirements({ page: 1, pageSize: 5 }), "/vendor-portal/requirements", { params: { query: { page: 1, pageSize: 5 } } }],
    ["usePortalTickets", () => usePortalTickets({ page: 1, pageSize: 5 }), "/vendor-portal/tickets", { params: { query: { page: 1, pageSize: 5 } } }],
    ["usePortalBroadcasts", () => usePortalBroadcasts({ page: 1, pageSize: 5 }), "/vendor-portal/broadcasts", { params: { query: { page: 1, pageSize: 5 } } }],
    ["usePortalJobOpenNotices", () => usePortalJobOpenNotices({ page: 1, pageSize: 5 }), "/vendor-portal/job-open-notices", { params: { query: { page: 1, pageSize: 5 } } }],
    ["usePortalVerification", () => usePortalVerification(), "/vendor-portal/verification", undefined],
    ["usePortalProfile", () => usePortalProfile(), "/vendor-portal/profile", undefined],
    ["usePortalDocRequests", () => usePortalDocRequests(), "/vendor-portal/document-requests", { params: { query: { pageSize: 50 } } }],
    ["useSeats", () => useSeats({ page: 1, pageSize: 20 }), "/vendor-portal/seats", { params: { query: { page: 1, pageSize: 20 } } }],
  ])("%s reads its endpoint", async (_name, hook, path, options) => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = setup(hook);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    if (options) expect(api.GET).toHaveBeenCalledWith(path, options);
    else expect(api.GET).toHaveBeenCalledWith(path);
  });

  it("turns a failed read into an ApiError carrying the API's sentence", async () => {
    api.GET.mockResolvedValue(fail(403, "Only the main login can do this."));
    const { result } = setup(() => useSeats({ page: 1, pageSize: 20 }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect((result.current.error as ApiError).status).toBe(403);
    expect(result.current.error?.message).toBe("Only the main login can do this.");
  });
});

describe("requirement choices", () => {
  it("asks for one picker page and sends the search only when there is one", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const first = setup(() => useRequirementChoices(""));
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/vendor-portal/requirements", { params: { query: { q: undefined, page: 1, pageSize: PICKER_SIZE } } });
    const second = setup(() => useRequirementChoices("java"));
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/vendor-portal/requirements", { params: { query: { q: "java", page: 1, pageSize: PICKER_SIZE } } });
  });

  it("reports whether any requirement is assigned", async () => {
    api.GET.mockResolvedValue(ok({ items: [{}], total: 1 }));
    const some = setup(() => useHasAssignedRequirements());
    await waitFor(() => expect(some.result.current).toBe(true));
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const none = setup(() => useHasAssignedRequirements());
    await waitFor(() => expect(api.GET).toHaveBeenCalledTimes(2));
    expect(none.result.current).toBe(false);
  });
});

describe("download hooks", () => {
  it.each([
    ["payout agreement", () => useDownloadPayoutAgreement(), "p1", "/vendor-portal/payouts/{id}/agreement", { params: { path: { id: "p1" } }, parseAs: "blob" }],
    ["all JDs", () => useDownloadAllJds(), undefined, "/vendor-portal/requirements/jds.zip", { parseAs: "blob" }],
    ["one JD", () => useDownloadJd(), "r1", "/vendor-portal/requirements/{id}/jd", { params: { path: { id: "r1" } }, parseAs: "blob" }],
    [
      "ticket evidence",
      () => useDownloadTicketEvidence(),
      { id: "t1", evidenceId: "e1" },
      "/vendor-portal/tickets/{id}/evidence/{evidenceId}",
      { params: { path: { id: "t1", evidenceId: "e1" } }, parseAs: "blob" },
    ],
    [
      "document request file",
      () => useDownloadDocRequestFile(),
      { id: "d1", fileId: "f1" },
      "/vendor-portal/document-requests/{id}/files/{fileId}",
      { params: { path: { id: "d1", fileId: "f1" } }, parseAs: "blob" },
    ],
  ])("fetches the %s as a blob", async (_name, hook, arg, path, options) => {
    const blob = new Blob(["x"]);
    api.GET.mockResolvedValue(ok(blob));
    const { result } = setup(hook as () => { mutateAsync: (a: unknown) => Promise<unknown> });
    let got: unknown;
    await act(async () => {
      got = await result.current.mutateAsync(arg);
    });
    expect(got).toBe(blob);
    expect(api.GET).toHaveBeenCalledWith(path, options);
  });
});

describe("submit a candidate", () => {
  const body = { name: "Deepa", phone: "9876543210" } as never;
  const resume = new File(["%PDF"], "resume.pdf", { type: "application/pdf" });
  const submission = { id: "s1", name: "Deepa" };

  it("saves the candidate, uploads the resume as multipart and refreshes the list when no requirement was chosen", async () => {
    api.POST.mockResolvedValue(ok(submission));
    api.PUT.mockResolvedValue(ok({}));
    const { result, client } = setup(() => useSubmitCandidate());
    const spy = vi.spyOn(client, "invalidateQueries");
    let got: unknown;
    await act(async () => {
      got = await result.current.mutateAsync({ body, resume });
    });
    expect(got).toEqual(submission);
    expect(api.POST).toHaveBeenCalledWith("/vendor-portal/submissions", { body });
    const putArgs = api.PUT.mock.calls[0]?.[1] as { params: unknown; bodySerializer: () => FormData };
    expect(putArgs.params).toEqual({ path: { id: "s1" } });
    expect(putArgs.bodySerializer().get("file")).toBe(resume);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendor-portal", "submissions"] });
    expect(api.POST).toHaveBeenCalledTimes(1);
  });

  it("puts the candidate forward into the chosen requirement with its answers", async () => {
    api.POST.mockResolvedValueOnce(ok(submission)).mockResolvedValueOnce(ok({ ...submission, stage: "SUBMITTED" }));
    api.PUT.mockResolvedValue(ok({}));
    const { result } = setup(() => useSubmitCandidate());
    await act(async () => {
      await result.current.mutateAsync({ body, resume, requirement: { id: "r1", answers: [{ questionId: "q1", answer: "Yes" }] } });
    });
    expect(api.POST).toHaveBeenLastCalledWith("/vendor-portal/submissions/{id}/submit", {
      params: { path: { id: "s1" } },
      body: { requirementId: "r1", answers: [{ questionId: "q1", answer: "Yes" }] },
    });
  });

  it("says the candidate was saved without a resume when the upload fails", async () => {
    api.POST.mockResolvedValue(ok(submission));
    api.PUT.mockResolvedValue(fail(413, "The file is too large."));
    const { result } = setup(() => useSubmitCandidate());
    await act(async () => {
      await result.current.mutateAsync({ body, resume }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const error = result.current.error as ResumeNotUploaded;
    expect(error).toBeInstanceOf(ResumeNotUploaded);
    expect(error.submission).toEqual(submission);
    expect(error.message).toBe("The file is too large.");
  });

  it("says the candidate was saved but not put forward when a gate refuses", async () => {
    api.POST.mockResolvedValueOnce(ok(submission)).mockResolvedValueOnce(fail(409, "Answer every question first."));
    api.PUT.mockResolvedValue(ok({}));
    const { result } = setup(() => useSubmitCandidate());
    await act(async () => {
      await result.current.mutateAsync({ body, resume, requirement: { id: "r1", answers: [] } }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const error = result.current.error as NotPutForward;
    expect(error).toBeInstanceOf(NotPutForward);
    expect(error.message).toBe("Answer every question first.");
  });

  it("still refreshes the list when saving the candidate itself fails", async () => {
    api.POST.mockResolvedValue(fail(400, "Phone is invalid."));
    const { result, client } = setup(() => useSubmitCandidate());
    const spy = vi.spyOn(client, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync({ body, resume }).catch(() => undefined);
    });
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(api.PUT).not.toHaveBeenCalled();
  });
});

describe("portal writes", () => {
  const file = new File(["x"], "proof.png", { type: "image/png" });

  it("uploads a resume to a submission and refreshes submissions", async () => {
    api.PUT.mockResolvedValue(ok({}));
    const { result, client } = setup(() => useUploadResume());
    const spy = vi.spyOn(client, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync({ id: "s1", file });
    });
    const args = api.PUT.mock.calls[0] as [string, { bodySerializer: () => FormData }];
    expect(args[0]).toBe("/vendor-portal/submissions/{id}/resume");
    expect(args[1].bodySerializer().get("file")).toBe(file);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendor-portal", "submissions"] });
  });

  it("puts a saved candidate forward, and refetches requirements when refused", async () => {
    api.POST.mockResolvedValueOnce(ok({})).mockResolvedValueOnce(fail(409, "Questions changed."));
    const { result, client } = setup(() => usePutForward());
    const spy = vi.spyOn(client, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync({ id: "s1", requirement: { id: "r1", answers: [] } });
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendor-portal", "submissions"] });
    await act(async () => {
      await result.current.mutateAsync({ id: "s1", requirement: { id: "r1", answers: [] } }).catch(() => undefined);
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendor-portal", "requirements"] });
  });

  it("raises a ticket and refreshes the ticket list even when it fails", async () => {
    api.POST.mockResolvedValueOnce(ok({ id: "t1" })).mockResolvedValueOnce(fail(402, "Plan limit reached."));
    const { result, client } = setup(() => useRaiseTicket());
    const spy = vi.spyOn(client, "invalidateQueries");
    const body = { kind: "PAYOUT" } as never;
    await act(async () => {
      await result.current.mutateAsync(body);
    });
    expect(api.POST).toHaveBeenCalledWith("/vendor-portal/tickets", { body });
    await act(async () => {
      await result.current.mutateAsync(body).catch(() => undefined);
    });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendor-portal", "tickets"] });
  });

  it("uploads ticket evidence and document request files as multipart", async () => {
    api.POST.mockResolvedValue(ok({}));
    const evidence = setup(() => useUploadTicketEvidence());
    await act(async () => {
      await evidence.result.current.mutateAsync({ id: "t1", file });
    });
    const [evidencePath, evidenceArgs] = api.POST.mock.calls[0] as [string, { bodySerializer: () => FormData }];
    expect(evidencePath).toBe("/vendor-portal/tickets/{id}/evidence");
    expect(evidenceArgs.bodySerializer().get("file")).toBe(file);

    const docs = setup(() => useUploadDocRequestFile());
    const spy = vi.spyOn(docs.client, "invalidateQueries");
    await act(async () => {
      await docs.result.current.mutateAsync({ id: "d1", file });
    });
    const [docPath, docArgs] = api.POST.mock.calls[1] as [string, { bodySerializer: () => FormData }];
    expect(docPath).toBe("/vendor-portal/document-requests/{id}/file");
    expect(docArgs.bodySerializer().get("file")).toBe(file);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendor-portal", "document-requests"] });
  });

  it("answers a job and refreshes requirements", async () => {
    api.PUT.mockResolvedValue(ok({}));
    const { result, client } = setup(() => useRespondToRequirement("r1"));
    const spy = vi.spyOn(client, "invalidateQueries");
    const body = { response: "ACCEPTED" } as never;
    await act(async () => {
      await result.current.mutateAsync(body);
    });
    expect(api.PUT).toHaveBeenCalledWith("/vendor-portal/requirements/{id}/response", { params: { path: { id: "r1" } }, body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendor-portal", "requirements"] });
  });

  it("marks a broadcast and a job notice seen", async () => {
    api.POST.mockResolvedValue(ok({}));
    const broadcast = setup(() => useMarkBroadcastSeen());
    await act(async () => {
      await broadcast.result.current.mutateAsync("b1");
    });
    expect(api.POST).toHaveBeenCalledWith("/vendor-portal/broadcasts/{id}/seen", { params: { path: { id: "b1" } } });
    const notice = setup(() => useMarkJobOpenNoticeSeen());
    await act(async () => {
      await notice.result.current.mutateAsync("n1");
    });
    expect(api.POST).toHaveBeenCalledWith("/vendor-portal/job-open-notices/{id}/seen", { params: { path: { id: "n1" } } });
  });
});

describe("recruiter seat writes", () => {
  it("creates a seat, resets a password and sets or clears a cap", async () => {
    api.POST.mockResolvedValue(ok({}));
    const create = setup(() => useCreateSeat());
    const body = { name: "Deepa", email: "deepa@agency.example", password: "long-enough" };
    await act(async () => {
      await create.result.current.mutateAsync(body);
    });
    expect(api.POST).toHaveBeenCalledWith("/vendor-portal/seats", { body });

    const reset = setup(() => useResetSeatPassword());
    await act(async () => {
      await reset.result.current.mutateAsync({ id: "s1", password: "new-password" });
    });
    expect(api.POST).toHaveBeenCalledWith("/vendor-portal/seats/{id}/password", { params: { path: { id: "s1" } }, body: { password: "new-password" } });

    const cap = setup(() => useSetSeatCap());
    await act(async () => {
      await cap.result.current.mutateAsync({ id: "s1", maxOpenSubmissions: null });
    });
    expect(api.POST).toHaveBeenCalledWith("/vendor-portal/seats/{id}/cap", { params: { path: { id: "s1" } }, body: { maxOpenSubmissions: null } });
  });

  it("switches a seat off or on and toasts the API's sentence when it is refused", async () => {
    api.POST.mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok({})).mockResolvedValueOnce(fail(404, "Seat not found."));
    const { result } = setup(() => useSetSeatDisabled());
    await act(async () => {
      await result.current.mutateAsync({ id: "s1", disabled: true });
    });
    expect(api.POST).toHaveBeenLastCalledWith("/vendor-portal/seats/{id}/disable", { params: { path: { id: "s1" } } });
    await act(async () => {
      await result.current.mutateAsync({ id: "s1", disabled: false });
    });
    expect(api.POST).toHaveBeenLastCalledWith("/vendor-portal/seats/{id}/enable", { params: { path: { id: "s1" } } });
    await act(async () => {
      await result.current.mutateAsync({ id: "s9", disabled: true }).catch(() => undefined);
    });
    expect(toast.error).toHaveBeenCalledWith("Seat not found.");
  });
});
