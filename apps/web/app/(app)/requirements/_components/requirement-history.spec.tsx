// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { RequirementHistory } from "./requirement-history";

const queries = vi.hoisted(() => ({ useAssignmentChanges: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => queries);

const row = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  action: "ASSIGNED",
  user: { id: "u2", name: "Deepa Recruiter", role: "RECRUITER" },
  changedBy: { id: "u1", name: "Deepa Lead" },
  createdAt: "2026-11-06T10:00:00.000Z",
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 10, ...over },
  isPending: false,
  error: null,
});

beforeEach(() => queries.useAssignmentChanges.mockReset());
afterEach(cleanup);

describe("Assignment history", () => {
  it("shows a loading state", () => {
    queries.useAssignmentChanges.mockReturnValue({ data: undefined, isPending: true, error: null });
    render(<RequirementHistory requirementId="r1" />);
    expect(screen.getByRole("heading", { name: "Assignment history" })).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows the API's message on a failure", () => {
    queries.useAssignmentChanges.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(404, ["Requirement not found."]) });
    render(<RequirementHistory requirementId="r1" />);
    expect(screen.getByText("Requirement not found.")).toBeTruthy();
  });

  it("explains an empty history", () => {
    queries.useAssignmentChanges.mockReturnValue(page([]));
    render(<RequirementHistory requirementId="r1" />);
    expect(screen.getByText(/Putting someone on this requirement/)).toBeTruthy();
  });

  it("lists who was put on and taken off, with role and who did it", () => {
    queries.useAssignmentChanges.mockReturnValue(
      page([row(), row({ id: "a2", action: "REMOVED", user: { id: "u3", name: "Deepa Lead", role: "TL" } })]),
    );
    render(<RequirementHistory requirementId="r1" />);
    expect(screen.getByText("Assigned")).toBeTruthy();
    expect(screen.getByText("Removed")).toBeTruthy();
    expect(screen.getByText("Deepa Recruiter")).toBeTruthy();
    expect(screen.getByText("Recruiter")).toBeTruthy();
    expect(screen.getByText("Team Lead")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });

  it("pages through a long history", async () => {
    queries.useAssignmentChanges.mockReturnValue(page([row()], { total: 30 }));
    render(<RequirementHistory requirementId="r1" />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useAssignmentChanges).toHaveBeenLastCalledWith("r1", 2);
  });
});
