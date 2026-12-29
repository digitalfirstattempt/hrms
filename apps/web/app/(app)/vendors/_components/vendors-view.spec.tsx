// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorsView } from "./vendors-view";

const mocks = vi.hoisted(() => ({ role: "BOSS", params: new URLSearchParams(), setParams: vi.fn(), useVendors: vi.fn(), useCustomFields: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => false }));
vi.mock("@/lib/quick-action", () => ({ useCreatePageFromUrl: vi.fn() }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.params, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/custom-field-list", () => ({ useCustomFields: mocks.useCustomFields }));
vi.mock("./queries", () => ({
  useVendors: mocks.useVendors,
  useManagerOptions: () => ({ data: { items: [] } }),
  useVendorRecruiterOptions: () => ({ data: { items: [] } }),
  useResumeVendorDraft: () => ({ mutate: vi.fn() }),
}));
vi.mock("./vendor-detail-sheet", () => ({ VendorDetailSheet: () => null }));
vi.mock("./vendor-form-sheet", () => ({ VendorFormSheet: () => null }));
vi.mock("./vendor-drafts-sheet", () => ({ VendorDraftsSheet: () => null }));

const asked = () => mocks.useVendors.mock.lastCall?.[0] as Record<string, unknown>;

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "BOSS";
  mocks.params = new URLSearchParams();
  mocks.setParams.mockReset();
  mocks.useVendors.mockReset().mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false });
  mocks.useCustomFields.mockReset().mockReturnValue({ data: { items: [{ id: "f1", label: "Grade", type: "SELECT", options: ["A", "B"], hint: null }] } });
});
afterEach(cleanup);

describe("VendorsView custom field filter (T-2427)", () => {
  it("sends the field and value from the URL with the other filters, and counts one panel filter", () => {
    mocks.params = new URLSearchParams("status=ACTIVE&field=f1&fieldValue=A");
    render(<VendorsView />);
    expect(asked()).toMatchObject({ status: "ACTIVE", customField: "f1", customValue: "A" });
    expect(screen.getByRole("button", { name: "Filters · 1" })).toBeTruthy();
    expect(screen.getByText("No vendors match these filters")).toBeTruthy();
  });

  it("sends nothing for a field without a value or one that is gone", () => {
    for (const query of ["field=f1", "field=gone&fieldValue=A"]) {
      mocks.params = new URLSearchParams(query);
      render(<VendorsView />);
      expect(asked()).not.toHaveProperty("customField");
      expect(screen.getByText("No vendors yet")).toBeTruthy();
      cleanup();
    }
  });

  it("Clear all removes the field and its value", async () => {
    mocks.params = new URLSearchParams("field=f1&fieldValue=A");
    render(<VendorsView />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Filters · 1" }));
    expect(screen.getByRole("combobox", { name: "Grade value" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    expect(mocks.setParams).toHaveBeenCalledWith(expect.objectContaining({ field: null, fieldValue: null, page: null }));
  });

  it("gives Accounts the filter too, which reads vendors (D-22425)", () => {
    mocks.role = "ACCOUNTS";
    mocks.params = new URLSearchParams("field=f1&fieldValue=A");
    render(<VendorsView />);
    expect(asked()).toMatchObject({ customField: "f1", customValue: "A" });
  });
});
