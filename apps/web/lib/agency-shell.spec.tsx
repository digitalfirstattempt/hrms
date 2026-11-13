// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAgencyShell } from "./agency-shell";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  api.GET.mockReset();
});

describe("useAgencyShell", () => {
  it("is empty until the branding loads", () => {
    api.GET.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useAgencyShell(), { wrapper });
    expect(result.current).toEqual({ agencyName: null, logoUrl: null });
  });

  it("gives the name and no logo when the agency has none", async () => {
    api.GET.mockResolvedValue(ok({ agencyName: "Deepa Staffing", logoVersion: null }));
    const { result } = renderHook(() => useAgencyShell(), { wrapper });
    await waitFor(() => expect(result.current.agencyName).toBe("Deepa Staffing"));
    expect(api.GET).toHaveBeenCalledTimes(1);
    expect(result.current.logoUrl).toBeNull();
  });

  it("fetches the logo as a data URL when the agency has one", async () => {
    api.GET.mockImplementation((path: string) =>
      Promise.resolve(path === "/agency-branding/shell" ? ok({ agencyName: "Deepa Staffing", logoVersion: 3 }) : ok(new Blob(["png"], { type: "image/png" }))),
    );
    const { result } = renderHook(() => useAgencyShell(), { wrapper });
    await waitFor(() => expect(result.current.logoUrl).toMatch(/^data:image\/png;base64,/));
    expect(api.GET).toHaveBeenCalledWith("/agency-branding/shell/logo", { parseAs: "blob" });
  });

  it("keeps the name but shows no logo when the logo cannot be loaded", async () => {
    api.GET.mockImplementation((path: string) =>
      Promise.resolve(path === "/agency-branding/shell" ? ok({ agencyName: "Deepa Staffing", logoVersion: 3 }) : { data: undefined, error: {}, response: { ok: false, status: 404 } }),
    );
    const { result } = renderHook(() => useAgencyShell(), { wrapper });
    await waitFor(() => expect(api.GET).toHaveBeenCalledTimes(2));
    expect(result.current.agencyName).toBe("Deepa Staffing");
    expect(result.current.logoUrl).toBeNull();
  });
});
