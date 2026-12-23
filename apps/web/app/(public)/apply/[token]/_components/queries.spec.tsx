// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));
vi.mock("@/lib/api/errors", async (importActual) => ({ ...(await importActual<typeof import("@/lib/api/errors")>()), unwrap: (result: unknown) => result }));

import { useApply, type ApplyBody } from "./queries";

const body: ApplyBody = { name: "Deepa", phone: "9876543210", email: null, customFields: { product: "Home loans", tags: ["A", "B"] } };

function setup() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const { result } = renderHook(() => useApply("t"), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  return { result, invalidate };
}

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ reference: "APP-0001" });
});

describe("useApply (T-2511)", () => {
  it("sends the answers as JSON text beside a resume, and leaves empty fields out", async () => {
    const { result } = setup();
    await act(() => result.current.mutateAsync({ ...body, resume: new File(["cv"], "deepa.pdf") }));
    const options = post.mock.calls[0]?.[1] as { body: ApplyBody; bodySerializer: (fields: ApplyBody) => FormData };
    const form = options.bodySerializer(options.body);
    expect(form.get("customFields")).toBe('{"product":"Home loans","tags":["A","B"]}');
    expect(form.get("name")).toBe("Deepa");
    expect(form.has("email")).toBe(false);
    expect(form.get("resume")).toBeInstanceOf(File);
  });

  it("sends plain JSON without a resume", async () => {
    const { result } = setup();
    await act(() => result.current.mutateAsync({ ...body, resume: null }));
    expect(post.mock.calls[0]?.[1]).toEqual({ params: { path: { token: "t" } }, body });
  });

  it("reads the questions again when one is refused, and only then", async () => {
    const { result, invalidate } = setup();
    post.mockRejectedValueOnce(new ApiError(400, ["This field no longer exists."], undefined, { "customFields.gone": ["This field no longer exists."] }));
    await act(() => result.current.mutateAsync({ ...body, resume: null }).catch(() => undefined));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["apply", "t"] });
    invalidate.mockClear();
    post.mockRejectedValueOnce(new ApiError(400, ["Enter your name."], undefined, { name: ["Enter your name."] }));
    await act(() => result.current.mutateAsync({ ...body, resume: null }).catch(() => undefined));
    expect(invalidate).not.toHaveBeenCalled();
  });
});
