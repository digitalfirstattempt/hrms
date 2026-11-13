// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { useOnboardingLink, useSubmitOnboarding, useUploadOnboardingDocument } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number) => ({ data: undefined, error: { message: "nope" }, response: { ok: false, status } });

function makeClient() {
  return new QueryClient();
}
function wrapperFor(client: QueryClient) {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return Wrapper;
}

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
});

describe("useOnboardingLink", () => {
  it("reads the link by token", async () => {
    api.GET.mockResolvedValue(ok({ submitted: false }));
    const { result } = renderHook(() => useOnboardingLink("tok"), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data).toEqual({ submitted: false }));
    expect(api.GET).toHaveBeenCalledWith("/client-onboarding/public/{token}", { params: { path: { token: "tok" } } });
  });

  it("does not retry a 404", async () => {
    api.GET.mockResolvedValue(fail(404));
    const { result } = renderHook(() => useOnboardingLink("tok"), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect(api.GET).toHaveBeenCalledTimes(1);
  });
});

describe("useSubmitOnboarding", () => {
  it("posts the details and refreshes the link", async () => {
    api.POST.mockResolvedValue(ok({ reference: "ONB-1" }));
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSubmitOnboarding("tok"), { wrapper: wrapperFor(client) });
    const body = { companyName: "Deepa Textiles", contacts: [] };
    result.current.mutate(body as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/client-onboarding/public/{token}", { params: { path: { token: "tok" } }, body });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["onboard", "tok"] });
  });
});

describe("useUploadOnboardingDocument", () => {
  it("posts the file as multipart with its kind and refreshes the link", async () => {
    api.POST.mockResolvedValue(ok({ fileName: "gst.pdf" }));
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useUploadOnboardingDocument("tok"), { wrapper: wrapperFor(client) });
    const file = new File(["x"], "gst.pdf");
    result.current.mutate({ kind: "GST_CERTIFICATE" as never, file });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const [path, options] = api.POST.mock.calls[0];
    expect(path).toBe("/client-onboarding/public/{token}/documents");
    expect(options.params).toEqual({ path: { token: "tok" }, query: { kind: "GST_CERTIFICATE" } });
    const form = options.bodySerializer() as FormData;
    expect((form.get("file") as File).name).toBe("gst.pdf");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["onboard", "tok"] });
  });
});
