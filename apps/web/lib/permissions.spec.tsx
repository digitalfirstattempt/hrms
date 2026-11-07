// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCan } from "./permissions";

const mocks = vi.hoisted(() => ({ role: "MANAGER", items: [] as { module: string; action: string; allowed: boolean }[] }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("@/lib/api/client", () => ({ api: { GET: async () => ({ data: { items: mocks.items }, response: { ok: true } }) } }));
vi.mock("@/lib/api/errors", () => ({ unwrap: async (p: Promise<{ data: unknown }>) => (await p).data }));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  mocks.role = "MANAGER";
  mocks.items = [];
});
afterEach(cleanup);

describe("useCan", () => {
  it("falls back to the role default before the answer arrives", () => {
    const { result } = renderHook(() => useCan("clients", "create"), { wrapper });
    expect(result.current).toBe(true);
  });

  it("follows a Block from GET /permissions/me", async () => {
    mocks.items = [{ module: "clients", action: "create", allowed: false }];
    const { result } = renderHook(() => useCan("clients", "create"), { wrapper });
    await waitFor(() => expect(result.current).toBe(false));
  });

  it("follows a Grant", async () => {
    mocks.role = "TL";
    mocks.items = [{ module: "accounting", action: "export", allowed: true }];
    const { result } = renderHook(() => useCan("accounting", "export"), { wrapper });
    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
  });
});
