// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRunMigration, type MigrationInput } from "./data-migration-queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => vi.clearAllMocks());

/** The multipart body `useRunMigration` sends for `input`. */
async function sent(input: Partial<MigrationInput>): Promise<FormData> {
  api.POST.mockReturnValue(Promise.resolve({ data: { validateOnly: true }, response: { ok: true, status: 200 } }));
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useRunMigration(), { wrapper });
  result.current.mutate({ entity: "CLIENT", file: new File(["x"], "c.csv"), mapping: { name: "Company" }, validateOnly: true, ...input });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return api.POST.mock.calls[0][1].bodySerializer() as FormData;
}

describe("useRunMigration (T-2428)", () => {
  it("sends the custom mapping as JSON next to the standard one", async () => {
    const form = await sent({ customMapping: { f1: "Region" } });
    expect(form.get("mapping")).toBe('{"name":"Company"}');
    expect(form.get("customMapping")).toBe('{"f1":"Region"}');
  });

  it.each([undefined, {}])("leaves it out when it is %j", async (customMapping) => {
    expect((await sent({ customMapping })).has("customMapping")).toBe(false);
  });
});
