// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GSTIN_CHECKSUM_MESSAGE, GSTIN_MESSAGE, PAN_MESSAGE } from "@fa/shared";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorIdentity } from "./vendor-identity";

const mutate = vi.hoisted(() => vi.fn());
const identity = {
  aadhaar: null,
  pan: "XXXXXX234F",
  companyPan: "XXXXXX939F",
  gstin: "XXXXXXXXXXX1ZA",
  bankAccount: null,
  bankName: null,
  ifsc: null,
  accountHolderName: null,
  authorizedPersonName: "Deepa",
  duplicates: [],
};
vi.mock("./queries", () => ({
  useVendorIdentity: () => ({ data: identity, error: null, isPending: false, refetch: vi.fn() }),
  useUpdateVendorIdentity: () => ({ mutate, isPending: false, error: null }),
  useRevealVendorIdentity: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "BOSS" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const plain = { bankName: null, ifsc: null, accountHolderName: null };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save details" }));
function edit(vendorType: "AGENCY" | "FREELANCER") {
  render(<VendorIdentity vendor={{ id: "v1", name: "Deepa Staffing", vendorType, verificationStatus: "PENDING_REVIEW" } as never} canWrite />);
  fireEvent.click(screen.getByRole("button", { name: "Edit identity details" }));
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
});
afterEach(cleanup);

describe("VendorIdentity form: PAN, company PAN and GSTIN (T-2441b)", () => {
  it("marks every wrong number with the shared sentence and sends nothing", () => {
    edit("AGENCY");
    type("Authorized person's PAN", "12345");
    type("Company PAN", "ABCDE12345");
    type("GSTIN (optional)", "27AAPFU0939F1ZA");
    save();
    expect(mutate).not.toHaveBeenCalled();
    expect(document.getElementById("vendor-identity-pan-error")?.textContent).toBe(PAN_MESSAGE);
    expect(document.getElementById("vendor-identity-companyPan-error")?.textContent).toBe(PAN_MESSAGE);
    expect(document.getElementById("vendor-identity-gstin-error")?.textContent).toBe(GSTIN_CHECKSUM_MESSAGE);
  });

  it("sends valid numbers with the spaces and dashes the API drops", () => {
    edit("AGENCY");
    type("Authorized person's PAN", "abcde-1234-f");
    type("Company PAN", "AAPFU0939F");
    type("GSTIN (optional)", "27 AAPFU0939F 1ZV");
    save();
    expect(mutate.mock.calls[0]?.[0]).toEqual({ ...plain, authorizedPersonName: "Deepa", pan: "abcde-1234-f", companyPan: "AAPFU0939F", gstin: "27 AAPFU0939F 1ZV" });
  });

  it("saves with stored numbers left alone, whatever they are", () => {
    edit("AGENCY");
    save();
    expect(mutate.mock.calls[0]?.[0]).toEqual({ ...plain, authorizedPersonName: "Deepa" });
  });

  it("drops the sentence of a number that is being removed", () => {
    edit("AGENCY");
    type("GSTIN (optional)", "x");
    save();
    expect(screen.getByText(GSTIN_MESSAGE)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove GSTIN (optional)" }));
    expect(screen.queryByText(GSTIN_MESSAGE)).toBeNull();
    save();
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ gstin: null });
  });

  it("asks a freelancer for their own PAN only, with the same rule", () => {
    edit("FREELANCER");
    expect(screen.queryByLabelText("Company PAN")).toBeNull();
    type("PAN", "bad");
    save();
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByText(PAN_MESSAGE)).toBeTruthy();
  });
});
