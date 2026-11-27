// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCan, useCanCheck } from "./permissions";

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

describe("useCanCheck", () => {
  it("answers each module and action with the role default before the answer arrives", () => {
    mocks.role = "ACCOUNTS";
    const { result } = renderHook(() => useCanCheck(), { wrapper });
    expect(result.current("accounting", "export")).toBe(true);
    expect(result.current("clients", "create")).toBe(false);
  });

  it("follows the overrides from GET /permissions/me per module and action", async () => {
    mocks.role = "ACCOUNTS";
    mocks.items = [{ module: "accounting", action: "export", allowed: false }];
    const { result } = renderHook(() => useCanCheck(), { wrapper });
    await waitFor(() => expect(result.current("accounting", "export")).toBe(false));
    expect(result.current("clients", "create")).toBe(false);
  });
});
