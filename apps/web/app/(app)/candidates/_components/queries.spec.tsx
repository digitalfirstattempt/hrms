// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { useLogCandidateContact, useLogCandidateContacts, useSetApplicationCallStatus } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 201 } });
const refused = (statusCode: number, message: string) => ({ data: undefined, error: { statusCode, message }, response: { ok: false, status: statusCode } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const body = { id: "cand1", channel: "CALL" as const, outcome: "INTERESTED" as const, note: "" };

beforeEach(() => {
  api.POST.mockReset();
  api.PUT.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("useLogCandidateContact (T-2443)", () => {
  it("posts the contact for the candidate without the id in the body", async () => {
    api.POST.mockResolvedValue(ok({ id: "c1" }));
    const { result } = renderHook(() => useLogCandidateContact(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(body);
    });
    expect(api.POST).toHaveBeenCalledWith("/candidates/{candidateId}/contacts", {
      params: { path: { candidateId: "cand1" } },
      body: { channel: "CALL", outcome: "INTERESTED", note: "" },
    });
  });

  it("refreshes the candidate list, the contact log and re-engagement, and drops the cached pipeline gate", async () => {
    api.POST.mockResolvedValue(ok({ id: "c1" }));
    client.setQueryData(["candidates", "pipeline", "duplicate-check", "cand1", null], { lastContactOutcome: null });
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useLogCandidateContact(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(body);
    });
    // The whole slug: the list, the contact log, re-engagement and Not interested (T-2507).
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates"] });
    // The call also sets the status of the application they came from (T-2542).
    expect(spy).toHaveBeenCalledWith({ queryKey: ["job-applications"] });
    expect(client.getQueryData(["candidates", "pipeline", "duplicate-check", "cand1", null])).toBeUndefined();
  });

  it("refreshes nothing when the API refuses the contact", async () => {
    api.POST.mockResolvedValue(refused(409, "Contacted recently."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useLogCandidateContact(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(body).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect((result.current.error as ApiError).status).toBe(409);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("useLogCandidateContacts (T-2458)", () => {
  const bulk = { candidateIds: ["cand1", "cand2"], channel: "CALL" as const, outcome: "NO_RESPONSE" as const, note: "Switched off" };

  it("posts the body to the bulk route and returns the API's per-candidate results", async () => {
    const answer = { logged: 1, failed: 1, results: [{ candidateId: "cand1", error: null }, { candidateId: "cand2", error: "This candidate was not found." }] };
    api.POST.mockResolvedValue(ok(answer));
    const { result } = renderHook(() => useLogCandidateContacts(), { wrapper });
    let out: unknown;
    await act(async () => {
      out = await result.current.mutateAsync(bulk);
    });
    expect(api.POST).toHaveBeenCalledWith("/candidate-contacts/bulk", { body: bulk });
    expect(out).toEqual(answer);
  });

  it("refreshes the list, every contact log and re-engagement, and drops each cached pipeline gate", async () => {
    api.POST.mockResolvedValue(ok({ logged: 2, failed: 0, results: [] }));
    client.setQueryData(["candidates", "pipeline", "duplicate-check", "cand1", null], { lastContactOutcome: null });
    client.setQueryData(["candidates", "pipeline", "duplicate-check", "cand2", null], { lastContactOutcome: null });
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useLogCandidateContacts(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(bulk);
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates"] });
    // The call also sets the status of the application they came from (T-2542).
    expect(spy).toHaveBeenCalledWith({ queryKey: ["job-applications"] });
    expect(client.getQueryData(["candidates", "pipeline", "duplicate-check", "cand1", null])).toBeUndefined();
    expect(client.getQueryData(["candidates", "pipeline", "duplicate-check", "cand2", null])).toBeUndefined();
  });

  it("refreshes nothing when the API refuses the whole request", async () => {
    api.POST.mockResolvedValue(refused(400, "Log a contact for at most 100 candidates at once."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useLogCandidateContacts(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(bulk).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as ApiError).status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("useSetApplicationCallStatus (T-2494)", () => {
  const call = { id: "app1", body: { status: "INTERESTED" as const, note: "Wants Pune" } };

  it("puts the status and refreshes the applications and Candidates, where it shows as the last outcome", async () => {
    api.PUT.mockResolvedValue(ok({ id: "app1" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetApplicationCallStatus(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(call);
    });
    expect(api.PUT).toHaveBeenCalledWith("/job-applications/{id}/call-status", { params: { path: { id: "app1" } }, body: call.body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["job-applications"] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates"] });
  });

  it("refreshes nothing when the API refuses the call", async () => {
    api.PUT.mockResolvedValue(refused(404, "This application was not found."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetApplicationCallStatus(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(call).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(spy).not.toHaveBeenCalled();
  });
});
