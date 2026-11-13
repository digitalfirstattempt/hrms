// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRegisterAgency, useResendVerification, useVerifyAgencyEmail } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  api.POST.mockReset();
  api.POST.mockResolvedValue(ok({ agencyName: "Deepa Staffing" }));
});

describe("agency registration hooks", () => {
  it("registers an agency with the public route", async () => {
    const { result } = renderHook(() => useRegisterAgency(), { wrapper });
    const body = { agencyName: "Deepa Staffing", ownerName: "Deepa", email: "deepa@example.com", phone: null, password: "a-long-password" };
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/agency-registrations/public", { body });
  });

  it("asks for another confirmation link", async () => {
    const { result } = renderHook(() => useResendVerification(), { wrapper });
    result.current.mutate("deepa@example.com");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/agency-registrations/public/resend", { body: { email: "deepa@example.com" } });
  });

  it("confirms the email behind a token and returns the agency", async () => {
    const { result } = renderHook(() => useVerifyAgencyEmail(), { wrapper });
    result.current.mutate("tok-1");
    await waitFor(() => expect(result.current.data).toEqual({ agencyName: "Deepa Staffing" }));
    expect(api.POST).toHaveBeenCalledWith("/agency-registrations/public/verify", { body: { token: "tok-1" } });
  });

  it("throws the API's error for a refused request", async () => {
    api.POST.mockResolvedValue({ data: undefined, error: { message: "Bad token" }, response: { ok: false, status: 404 } });
    const { result } = renderHook(() => useVerifyAgencyEmail(), { wrapper });
    result.current.mutate("bad");
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toBe("Bad token");
  });
});
