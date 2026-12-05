// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { useLogCandidateContact } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 201 } });
const refused = (statusCode: number, message: string) => ({ data: undefined, error: { statusCode, message }, response: { ok: false, status: statusCode } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const body = { id: "cand1", channel: "CALL" as const, outcome: "INTERESTED" as const, note: "" };

beforeEach(() => {
  api.POST.mockReset();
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
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates", "list"] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates", "contacts", "cand1"] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates", "reengagement"] });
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
