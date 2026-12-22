// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MyLineups } from "./my-lineups-view";

const mocks = vi.hoisted(() => ({ params: "", setParams: vi.fn(), useLineups: vi.fn() }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(mocks.params), setParams: mocks.setParams, page: 1 }) }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => ({
  usePortalLineups: mocks.useLineups,
  useSetPortalReferenceRemark: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.params = "";
  mocks.useLineups.mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, isPending: false, isFetching: false, error: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("MyLineups stage filter (T-2508)", () => {
  it("asks for the stage in the link the dashboard card opens", () => {
    mocks.params = "stage=SELECTED_OR_JOINED";
    render(<MyLineups />);
    expect(mocks.useLineups).toHaveBeenCalledWith(expect.objectContaining({ stage: "SELECTED_OR_JOINED", page: 1 }));
    expect(screen.getByRole("combobox", { name: "Filter by stage" }).textContent).toBe("Selected or joined now");
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("asks for every stage without one, and for a stage it does not know", () => {
    render(<MyLineups />);
    expect(mocks.useLineups).toHaveBeenLastCalledWith(expect.objectContaining({ stage: undefined }));
    expect(screen.getByText("No lineups yet")).toBeTruthy();
    cleanup();
    mocks.params = "stage=HIRED";
    render(<MyLineups />);
    expect(mocks.useLineups).toHaveBeenLastCalledWith(expect.objectContaining({ stage: undefined }));
  });

  it("puts the chosen stage in the URL and goes back to page 1", async () => {
    render(<MyLineups />);
    await userEvent.setup().click(screen.getByRole("combobox", { name: "Filter by stage" }));
    await userEvent.setup().click(screen.getByRole("option", { name: "Joined now" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ stage: "JOINED", page: null });
  });
});
