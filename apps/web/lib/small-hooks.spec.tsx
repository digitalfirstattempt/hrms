// @vitest-environment jsdom
import { stageName, STAGES } from "@fa/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCandidateFields } from "./candidate-fields";
import { CANDIDATE_SEARCH_LIMIT, CANDIDATE_SEARCH_MIN_LENGTH, useCandidateSearch } from "./candidate-search";
import { useChatUnread } from "./chat-unread";
import { useInterviews } from "./interviews";
import { useEmailInvoice } from "./invoice-emails";
import { useMyPayslipsOpen } from "./my-payslips";
import { usePipelineConfig, useStageName } from "./pipeline-config";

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

describe("useChatUnread", () => {
  it("reads the unread count under the chat key", async () => {
    api.GET.mockResolvedValue(ok({ count: 3 }));
    const client = makeClient();
    const { result } = renderHook(() => useChatUnread(5_000), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.data).toEqual({ count: 3 }));
    expect(api.GET).toHaveBeenCalledWith("/chat/unread");
    expect(client.getQueryData(["chat", "unread"])).toEqual({ count: 3 });
  });

  it("works with the default poll interval", async () => {
    api.GET.mockResolvedValue(ok({ count: 0 }));
    const { result } = renderHook(() => useChatUnread(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });
});

describe("useMyPayslipsOpen", () => {
  it("asks the API whether payslips are open", async () => {
    api.GET.mockResolvedValue(ok({ open: true }));
    const { result } = renderHook(() => useMyPayslipsOpen(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data).toEqual({ open: true }));
    expect(api.GET).toHaveBeenCalledWith("/my-payslips/status");
  });

  it("does not call the API for a role with no such entry", () => {
    const { result } = renderHook(() => useMyPayslipsOpen(false), { wrapper: wrapperFor(makeClient()) });
    expect(result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
  });
});

describe("useCandidateFields", () => {
  it("reads one page of live fields", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useCandidateFields(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const [path, options] = api.GET.mock.calls[0];
    expect(path).toBe("/candidate-fields");
    expect(options.params.query.page).toBe(1);
    expect(options.params.query.pageSize).toBeGreaterThan(0);
  });

  it("stays idle when disabled", () => {
    const { result } = renderHook(() => useCandidateFields(false), { wrapper: wrapperFor(makeClient()) });
    expect(result.current.fetchStatus).toBe("idle");
  });
});

describe("useCandidateSearch", () => {
  it("searches with the text and the palette's page size", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useCandidateSearch("Deepa", true), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/candidates", { params: { query: { q: "Deepa", pageSize: CANDIDATE_SEARCH_LIMIT } } });
  });

  it("does not search below the minimum length or while disabled", () => {
    const short = renderHook(() => useCandidateSearch("D".repeat(CANDIDATE_SEARCH_MIN_LENGTH - 1), true), { wrapper: wrapperFor(makeClient()) });
    expect(short.result.current.fetchStatus).toBe("idle");
    const off = renderHook(() => useCandidateSearch("Deepa", false), { wrapper: wrapperFor(makeClient()) });
    expect(off.result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
  });
});

describe("useInterviews", () => {
  it("lists a page narrowed by when and outcome", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useInterviews("UPCOMING" as never, 2, 10, true, "SELECTED" as never), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/interviews", { params: { query: { when: "UPCOMING", page: 2, pageSize: 10, outcome: "SELECTED" } } });
  });

  it("stays idle when disabled", () => {
    const { result } = renderHook(() => useInterviews("UPCOMING" as never, 1, 10, false), { wrapper: wrapperFor(makeClient()) });
    expect(result.current.fetchStatus).toBe("idle");
  });
});

describe("useEmailInvoice", () => {
  it("posts the invoice mail and reloads its history and the collections list", async () => {
    api.POST.mockResolvedValue(ok({}));
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useEmailInvoice(), { wrapper: wrapperFor(client) });
    result.current.mutate({ invoiceId: "inv-1", kind: "INVOICE" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/invoices/{id}/email", { params: { path: { id: "inv-1" } } });
    expect(invalidate.mock.calls.map((c) => c[0]?.queryKey)).toEqual([["invoices", "emails", "inv-1"], ["invoices", "collections"]]);
  });

  it("sends a reminder to the remind route", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useEmailInvoice(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate({ invoiceId: "inv-2", kind: "REMINDER" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/invoices/{id}/remind", { params: { path: { id: "inv-2" } } });
  });

  it("still reloads the history when the send fails", async () => {
    api.POST.mockResolvedValue(fail(502, "Mail down"));
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useEmailInvoice(), { wrapper: wrapperFor(client) });
    result.current.mutate({ invoiceId: "inv-3", kind: "REMINDER" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidate).toHaveBeenCalledTimes(2);
  });
});

describe("pipeline config", () => {
  it("reads the agency's stage rules", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => usePipelineConfig(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/pipeline-config");
  });

  it("names a stage by default while the config loads", () => {
    api.GET.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useStageName(), { wrapper: wrapperFor(makeClient()) });
    expect(result.current(STAGES[0])).toBe(stageName(undefined, STAGES[0]));
  });

  it("uses the agency's own name once loaded", async () => {
    const items = [{ stage: STAGES[0], name: "Deepa's stage" }];
    api.GET.mockResolvedValue(ok({ items }));
    const { result } = renderHook(() => useStageName(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current(STAGES[0])).toBe(stageName(items as never, STAGES[0])));
  });
});
