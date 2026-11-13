// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSla } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe("useSla", () => {
  it("asks for one clock with its filters", async () => {
    api.GET.mockResolvedValue({ data: { items: [] }, error: undefined, response: { ok: true, status: 200 } });
    const { result } = renderHook(() => useSla({ clock: "JOINING", state: "BREACHED", page: 1, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/sla", { params: { query: { clock: "JOINING", state: "BREACHED", page: 1, pageSize: 20 } } });
  });

  it("reports the API's sentence on a refusal", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { message: "No access." }, response: { ok: false, status: 403 } });
    const { result } = renderHook(() => useSla({ clock: "FEEDBACK", page: 1, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("No access.");
  });
});
