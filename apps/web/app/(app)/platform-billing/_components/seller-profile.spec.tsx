// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GSTIN_CHECKSUM_MESSAGE, GSTIN_MESSAGE } from "@fa/shared";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SellerProfile } from "./seller-profile";

const mutate = vi.hoisted(() => vi.fn());
const mocks = vi.hoisted(() => ({ gstin: null as string | null }));
vi.mock("./queries", () => ({
  useSellerProfile: () => ({ data: { legalName: "Deepa Platform", gstin: mocks.gstin, address: "12 Test Road", sacCode: null, placeOfSupply: null }, error: null, refetch: vi.fn() }),
  useUpdateSellerProfile: () => ({ mutate, isPending: false, error: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** Opens the form with `stored` as the saved GSTIN, types `typed` (unless left out) and saves. */
function saveWith(stored: string | null, typed?: string) {
  mocks.gstin = stored;
  render(<SellerProfile />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  if (typed !== undefined) fireEvent.change(screen.getByLabelText(/^GSTIN/), { target: { value: typed } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
});
afterEach(cleanup);

describe("SellerProfile GSTIN (T-2441b)", () => {
  it.each([
    ["27AAPFU0939F1ZA", GSTIN_CHECKSUM_MESSAGE],
    ["27AAPFU", GSTIN_MESSAGE],
    ["", GSTIN_MESSAGE],
  ])("holds %j back with the shared sentence by the field", (typed, message) => {
    saveWith("27AAPFU0939F1ZV", typed);
    expect(mutate).not.toHaveBeenCalled();
    expect(document.getElementById("gstin-error")?.textContent).toBe(message);
  });

  it("sends a new valid GSTIN in capitals with the whole profile", () => {
    saveWith(null, " 27aapfu0939f1zv ");
    expect(mutate.mock.calls[0]?.[0]).toEqual({ legalName: "Deepa Platform", gstin: "27AAPFU0939F1ZV", address: "12 Test Road", sacCode: null });
  });

  it("sends an unchanged GSTIN as stored, unchecked, even one the rule refuses today", () => {
    saveWith("27AAPFU0939F1ZA");
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ gstin: "27AAPFU0939F1ZA" });
  });
});
