// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

import { type PortalDocumentRow, useDownloadPortalDocument } from "./queries";

const wrapper = (client: QueryClient) =>
  function Wrap({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

const row = (over: Partial<PortalDocumentRow>): PortalDocumentRow => ({
  source: "FILE",
  id: "f1",
  requestId: null,
  agreementId: null,
  kind: "PAN_CARD",
  title: "PAN card",
  fileName: "pan.pdf",
  sizeBytes: 1024,
  uploadedAt: "2026-12-01T10:00:00.000Z",
  uploadedBy: "You",
  expiresOn: null,
  archivedAt: null,
  downloadUrl: "/vendor-portal/files/f1/download",
  ...over,
});

const blob = new Blob(["%PDF-1.4"]);

async function download(target: PortalDocumentRow) {
  const { result } = renderHook(() => useDownloadPortalDocument(), { wrapper: wrapper(new QueryClient()) });
  let out: unknown;
  await act(async () => {
    out = await result.current.mutateAsync(target);
  });
  return out;
}

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({ data: blob, response: { ok: true } });
});

describe("useDownloadPortalDocument (T-2461, D-22461)", () => {
  it("opens the signed agreement through the portal agreement route", async () => {
    const out = await download(row({ source: "AGREEMENT", id: "v1", kind: "AGREEMENT", title: "Signed agreement", downloadUrl: "/vendor-portal/files/agreement" }));
    expect(get).toHaveBeenCalledWith("/vendor-portal/files/agreement", { parseAs: "blob" });
    expect(out).toBe(blob);
  });

  it("opens a request file through the document request route", async () => {
    await download(row({ source: "REQUEST", id: "rf1", requestId: "r1" }));
    expect(get).toHaveBeenCalledWith("/vendor-portal/document-requests/{id}/files/{fileId}", { params: { path: { id: "r1", fileId: "rf1" } }, parseAs: "blob" });
  });

  it("opens an uploaded file, and a request row with no request id, through the file route", async () => {
    await download(row({}));
    await download(row({ source: "REQUEST", id: "rf2", requestId: null }));
    expect(get.mock.calls).toEqual([
      ["/vendor-portal/files/{fileId}/download", { params: { path: { fileId: "f1" } }, parseAs: "blob" }],
      ["/vendor-portal/files/{fileId}/download", { params: { path: { fileId: "rf2" } }, parseAs: "blob" }],
    ]);
  });

  it("fails when the API answers 404", async () => {
    get.mockResolvedValue({ data: undefined, error: { message: "There is no signed agreement on file.", statusCode: 404 }, response: { ok: false, status: 404 } });
    await expect(download(row({ source: "AGREEMENT", id: "v1" }))).rejects.toThrow("There is no signed agreement on file.");
  });
});
