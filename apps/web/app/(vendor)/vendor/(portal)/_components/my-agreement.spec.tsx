// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  agreement: { data: undefined as unknown, error: null as unknown, isPending: false },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));
vi.mock("./queries", () => ({
  usePortalAgreement: () => mocks.agreement,
  useDownloadAgreementPdf: () => ({ mutate: vi.fn(), isPending: false }),
  useAcceptAgreement: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

import { MyAgreement } from "./my-agreement";

const agreement = (over: Record<string, unknown> = {}) => ({
  required: false, accepted: true, acceptedVersion: 2, currentVersion: 2, state: "ACTIVE", body: "Terms", effectiveFrom: "2026-10-01T00:00:00.000Z", pdf: null, ...over,
});

beforeEach(() => {
  mocks.agreement = { data: agreement(), error: null, isPending: false };
});
afterEach(cleanup);

describe("MyAgreement (T-2372)", () => {
  it("names the accepted version and the version in force", () => {
    render(<MyAgreement />);
    expect(screen.getByText(/You accepted version 2\./).textContent).toContain("Version 2 is in force since 1 Oct 2026.");
    expect(screen.getByRole("button", { name: /Download this agreement/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /agreement PDF/ })).toBeNull();
  });

  it("offers the PDF when the version carries one", () => {
    mocks.agreement = { data: agreement({ pdf: { fileName: "a.pdf", sizeBytes: 2048 } }), error: null, isPending: false };
    render(<MyAgreement />);
    expect(screen.getByRole("button", { name: /Download the agreement PDF/ })).toBeTruthy();
  });

  it("says when nothing is accepted yet and the built-in first version has no date", () => {
    mocks.agreement = { data: agreement({ acceptedVersion: null, currentVersion: 1, effectiveFrom: null }), error: null, isPending: false };
    render(<MyAgreement />);
    expect(screen.getByText(/Not accepted yet\./).textContent).toContain("Version 1 is in force.");
  });

  it("shows the load error", () => {
    mocks.agreement = { data: undefined, error: new Error("Boom"), isPending: false };
    render(<MyAgreement />);
    expect(screen.getByText(/Boom|went wrong/)).toBeTruthy();
  });
});
