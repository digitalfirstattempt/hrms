// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CompanySection } from "./company-section";

const hooks = vi.hoisted(() => ({ useCompanySettings: vi.fn(), useSaveCompanySettings: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/app/(app)/invoices/_components/queries", () => hooks);
vi.mock("sonner", () => ({ toast }));

const settings = (over: Record<string, unknown> = {}) => ({
  gstin: "27AAPFU0939F1ZV",
  state: "Maharashtra",
  legalName: "Deepa Staffing Private Limited",
  address: "12 Test Road, Pune",
  bankHolder: "Deepa Staffing Private Limited",
  bankName: "Test Bank",
  bankBranch: "Pune Main",
  bankAccountNumber: "000123456789",
  bankIfsc: "TEST0000001",
  sacCode: "998512",
  terms: "Payment within 30 days.",
  signatoryName: "Deepa",
  signatoryTitle: "Director",
  stateCode: "27",
  pan: "AAPFU0939F",
  gstRatePercent: 18,
  numberPrefix: "FA",
  nextInvoiceNumber: "FA/26-27/0005",
  staffingNumberPrefix: "SI",
  nextStaffingInvoiceNumber: "SI/26-27/0001",
  missing: [] as string[],
  updatedAt: "2026-10-29T06:00:00.000Z",
  ...over,
});

const mutate = vi.fn();

function setup(data: Record<string, unknown> = settings()) {
  hooks.useCompanySettings.mockReturnValue({ data, error: null, isPending: false, refetch: vi.fn() });
  hooks.useSaveCompanySettings.mockReturnValue({ mutate, isPending: false, error: null });
  render(<CompanySection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  toast.success.mockReset();
});
afterEach(cleanup);

describe("CompanySection", () => {
  it("shows what is saved", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Company details" })).toBeTruthy();
    expect((screen.getByLabelText(/^GSTIN/) as HTMLInputElement).value).toBe("27AAPFU0939F1ZV");
    expect((screen.getByLabelText("Legal name") as HTMLInputElement).value).toBe("Deepa Staffing Private Limited");
    expect((screen.getByLabelText("IFSC") as HTMLInputElement).value).toBe("TEST0000001");
    expect((screen.getByLabelText("Declaration and terms") as HTMLTextAreaElement).value).toBe("Payment within 30 days.");
  });

  it("prints what the API worked out and says invoices can be raised (T-857)", () => {
    setup();
    const group = screen.getByRole("group", { name: "GST invoice setup" });
    for (const text of ["27", "AAPFU0939F", "18%", "FA", "FA/26-27/0005", "Ready: invoices can be raised."]) {
      expect(group.textContent).toContain(text);
    }
  });

  it("names what still blocks a raise (T-857)", () => {
    setup(settings({ gstin: null, state: null, stateCode: null, pan: null, missing: ["GSTIN", "state", "IFSC"], updatedAt: null }));
    const group = screen.getByRole("group", { name: "GST invoice setup" });
    expect(group.textContent).toContain("Still missing: GSTIN, state, IFSC.");
    expect(group.textContent).toContain("Not set");
  });

  it("starts empty when nothing is set yet", () => {
    setup(settings({ gstin: null, state: null, legalName: null, address: null, sacCode: null, updatedAt: null }));
    expect((screen.getByLabelText(/^GSTIN/) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Registered address") as HTMLTextAreaElement).value).toBe("");
  });

  it("saves every field, trimmed, with the GSTIN and IFSC in capitals, and an emptied field as empty text", async () => {
    const user = setup();
    const ifsc = screen.getByLabelText("IFSC");
    await user.clear(ifsc);
    await user.type(ifsc, "test0000009");
    const terms = screen.getByLabelText("Declaration and terms");
    await user.clear(terms);
    await user.click(screen.getByRole("button", { name: "Save company details" }));
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]?.[0]).toEqual({
      gstin: "27AAPFU0939F1ZV",
      state: "Maharashtra",
      legalName: "Deepa Staffing Private Limited",
      address: "12 Test Road, Pune",
      bankHolder: "Deepa Staffing Private Limited",
      bankName: "Test Bank",
      bankBranch: "Pune Main",
      bankAccountNumber: "000123456789",
      bankIfsc: "TEST0000009",
      sacCode: "998512",
      terms: "",
      signatoryName: "Deepa",
      signatoryTitle: "Director",
    });
    (mutate.mock.calls[0]?.[1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Company details saved.");
  });

  it("shows a load error instead of the form", () => {
    hooks.useCompanySettings.mockReturnValue({ data: undefined, error: new Error("down"), isPending: false, refetch: vi.fn() });
    hooks.useSaveCompanySettings.mockReturnValue({ mutate, isPending: false, error: null });
    render(<CompanySection />);
    expect(screen.queryByLabelText("Legal name")).toBeNull();
  });
});
