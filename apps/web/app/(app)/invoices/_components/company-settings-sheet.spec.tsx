// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GSTIN_CHECKSUM_MESSAGE, GSTIN_STATE_MESSAGE } from "@fa/shared";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CompanySettingsSheet } from "./company-settings-sheet";

const mutate = vi.hoisted(() => vi.fn());
const mocks = vi.hoisted(() => ({ gstin: null as string | null }));
vi.mock("./queries", () => ({
  useCompanySettings: () => ({ data: { gstin: mocks.gstin, state: "Maharashtra" }, error: null, isPending: false }),
  useSaveCompanySettings: () => ({ mutate, isPending: false, error: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function saveWith(stored: string | null, typed?: string) {
  mocks.gstin = stored;
  render(<CompanySettingsSheet open onOpenChange={vi.fn()} role="BOSS" />);
  if (typed !== undefined) fireEvent.change(screen.getByLabelText(/^GSTIN/), { target: { value: typed } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
});
afterEach(cleanup);

describe("CompanySettingsSheet GSTIN (T-2441b)", () => {
  it.each([
    ["27AAPFU0939F1ZA", GSTIN_CHECKSUM_MESSAGE],
    ["00AAPFU0939F1ZV", GSTIN_STATE_MESSAGE],
  ])("holds %j back with the shared sentence by the field", (typed, message) => {
    saveWith("27AAPFU0939F1ZV", typed);
    expect(mutate).not.toHaveBeenCalled();
    expect(document.getElementById("gstin-error")?.textContent).toBe(message);
  });

  it("sends a new valid GSTIN in capitals", () => {
    saveWith(null, "27aapfu0939f1zv");
    expect(mutate.mock.calls[0]?.[0]).toEqual({ gstin: "27AAPFU0939F1ZV", state: "Maharashtra" });
  });

  it("sends an unchanged GSTIN as stored, unchecked", () => {
    saveWith("27AAPFU0939F1ZA");
    expect(mutate.mock.calls[0]?.[0]).toEqual({ gstin: "27AAPFU0939F1ZA", state: "Maharashtra" });
  });
});
