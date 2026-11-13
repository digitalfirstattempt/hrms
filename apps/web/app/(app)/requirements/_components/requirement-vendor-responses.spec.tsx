// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { RequirementVendorResponses } from "./requirement-vendor-responses";

const queries = vi.hoisted(() => ({ useRequirementVendorResponses: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => queries);

const row = (over: Record<string, unknown> = {}) => ({
  vendorId: "v1",
  vendorName: "Deepa Staffing",
  vendorCode: 7,
  response: "ACCEPTED",
  note: null,
  respondedAt: "2026-11-06T10:00:00.000Z",
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 10, counts: { accepted: 2, interested: 1, declined: 3 }, ...over },
  isPending: false,
  error: null,
});
const noCounts = { accepted: 0, interested: 0, declined: 0 };

beforeEach(() => queries.useRequirementVendorResponses.mockReset());
afterEach(cleanup);

describe("Vendor responses on a requirement", () => {
  it("shows a loading state", () => {
    queries.useRequirementVendorResponses.mockReturnValue({ data: undefined, isPending: true, error: null });
    render(<RequirementVendorResponses requirementId="r1" />);
    expect(screen.queryByRole("group", { name: "Filter by response" })).toBeNull();
  });

  it("shows the API's message on a failure", () => {
    queries.useRequirementVendorResponses.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["Not your client."]) });
    render(<RequirementVendorResponses requirementId="r1" />);
    expect(screen.getByText("Not your client.")).toBeTruthy();
  });

  it("shows counts per answer, with All as the sum", () => {
    queries.useRequirementVendorResponses.mockReturnValue(page([row()]));
    render(<RequirementVendorResponses requirementId="r1" />);
    expect(screen.getByRole("button", { name: "All 6" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Accepted 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Interested 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Declined 3" })).toBeTruthy();
  });

  it("shows a vendor row with its code, answer and note", () => {
    queries.useRequirementVendorResponses.mockReturnValue(
      page([row({ note: "Can start Monday." }), row({ vendorId: "v2", vendorName: "Deepa Talent", vendorCode: 8, response: "DECLINED" })]),
    );
    render(<RequirementVendorResponses requirementId="r1" />);
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("VEN-0007")).toBeTruthy();
    expect(screen.getByText("Can start Monday.")).toBeTruthy();
    expect(screen.getByText("Deepa Talent")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });

  it("says no vendor has answered when nothing is filtered", () => {
    queries.useRequirementVendorResponses.mockReturnValue(page([], { counts: noCounts }));
    render(<RequirementVendorResponses requirementId="r1" />);
    expect(screen.getByText(/No vendor has answered yet/)).toBeTruthy();
  });

  it("filters by an answer, goes back to page 1, and can return to All", async () => {
    queries.useRequirementVendorResponses.mockReturnValue(page([], { counts: noCounts }));
    render(<RequirementVendorResponses requirementId="r1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Interested/ }));
    expect(queries.useRequirementVendorResponses).toHaveBeenLastCalledWith("r1", "INTERESTED", 1);
    expect(screen.getByText("No vendor gave this answer.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Interested/ }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: /^All/ }));
    expect(queries.useRequirementVendorResponses).toHaveBeenLastCalledWith("r1", undefined, 1);
  });

  it("pages and resets to page 1 when the filter changes", async () => {
    queries.useRequirementVendorResponses.mockReturnValue(page([row()], { total: 25 }));
    render(<RequirementVendorResponses requirementId="r1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useRequirementVendorResponses).toHaveBeenLastCalledWith("r1", undefined, 2);
    await user.click(screen.getByRole("button", { name: /^Accepted/ }));
    expect(queries.useRequirementVendorResponses).toHaveBeenLastCalledWith("r1", "ACCEPTED", 1);
  });
});
