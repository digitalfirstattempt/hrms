// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { RequirementChanges } from "./requirement-changes";

const queries = vi.hoisted(() => ({ useRequirementChanges: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => queries);

const change = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  fromStatus: "OPEN",
  toStatus: "OPEN",
  fromOpenings: 2,
  toOpenings: 2,
  fromPriority: "MEDIUM",
  toPriority: "MEDIUM",
  fromFeePaise: 100000,
  toFeePaise: 100000,
  changedBy: { id: "u1", name: "Deepa Manager" },
  createdAt: "2026-11-06T10:00:00.000Z",
  ...over,
});

const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 10, ...over },
  isPending: false,
  error: null,
});

beforeEach(() => queries.useRequirementChanges.mockReset());
afterEach(cleanup);

describe("Requirement change history", () => {
  it("shows a loading skeleton while the history loads", () => {
    queries.useRequirementChanges.mockReturnValue({ data: undefined, isPending: true, error: null });
    render(<RequirementChanges requirementId="r1" />);
    expect(screen.getByRole("heading", { name: "History" })).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows the API's message when the history cannot load", () => {
    queries.useRequirementChanges.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["You cannot see this history."]) });
    render(<RequirementChanges requirementId="r1" />);
    expect(screen.getByText("You cannot see this history.")).toBeTruthy();
  });

  it("explains an empty history", () => {
    queries.useRequirementChanges.mockReturnValue(page([]));
    render(<RequirementChanges requirementId="r1" />);
    expect(screen.getByText(/No changes recorded/)).toBeTruthy();
  });

  it("shows every field that moved, old to new, and who moved it", () => {
    queries.useRequirementChanges.mockReturnValue(
      page([change({ fromStatus: "OPEN", toStatus: "ON_HOLD", fromOpenings: 2, toOpenings: 5, fromPriority: "LOW", toPriority: "HIGH", fromFeePaise: null, toFeePaise: 250000 })]),
    );
    render(<RequirementChanges requirementId="r1" />);
    expect(screen.getByText("Status")).toBeTruthy();
    expect(screen.getByText("Open to")).toBeTruthy();
    expect(screen.getByText("Openings")).toBeTruthy();
    expect(screen.getByText("2 → 5")).toBeTruthy();
    expect(screen.getByText("Priority")).toBeTruthy();
    expect(screen.getByText("Low to")).toBeTruthy();
    expect(screen.getByText("Fee")).toBeTruthy();
    expect(screen.getByText(/Client's fee → ₹2,500/)).toBeTruthy();
    expect(screen.getByText(/Deepa Manager ·/)).toBeTruthy();
  });

  it("shows a fee going back to the client's fee and leaves out fields that did not move", () => {
    queries.useRequirementChanges.mockReturnValue(page([change({ fromFeePaise: 100000, toFeePaise: null })]));
    render(<RequirementChanges requirementId="r1" />);
    expect(screen.getByText(/₹1,000 → Client's fee/)).toBeTruthy();
    expect(screen.queryByText("Status")).toBeNull();
    expect(screen.queryByText("Openings")).toBeNull();
    expect(screen.queryByText("Priority")).toBeNull();
  });

  it("hides the pager when everything fits on one page", () => {
    queries.useRequirementChanges.mockReturnValue(page([change()]));
    render(<RequirementChanges requirementId="r1" />);
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });

  it("pages through a long history", async () => {
    queries.useRequirementChanges.mockReturnValue(page([change()], { total: 25 }));
    render(<RequirementChanges requirementId="r1" />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useRequirementChanges).toHaveBeenLastCalledWith("r1", 2);
  });
});
