// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE, STAGES } from "@fa/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  pipeline: vi.fn(),
  requirement: undefined as unknown,
  page: { items: [] as unknown[], total: 0 },
}));

vi.mock("@/lib/api/client", () => ({ api: { GET: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: { get: (key: string) => mocks.params[key] ?? null }, page: 1, setParams: mocks.setParams }),
}));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({
  useRequirement: () => ({ data: mocks.requirement, error: null }),
  useRequirementPipeline: (...args: unknown[]) => {
    mocks.pipeline(...args);
    return {
      data: {
        ...mocks.page,
        page: 1,
        pageSize: DEFAULT_PAGE_SIZE,
        stages: STAGES.map((stage) => ({ stage, total: 0 })),
      },
      error: null,
      isPending: false,
      isFetching: false,
    };
  },
}));

import { RequirementPipelineView } from "./requirement-pipeline-view";

const requirement = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  code: 12,
  title: "Telecaller",
  location: "Pune",
  client: { id: "c1", name: "Deepa Foods" },
  status: "OPEN",
  priority: "MEDIUM",
  openings: 3,
  assignments: [],
  archivedAt: null,
  archivedBy: null,
  counts: { aligned: 5, selected: 2, rejected: 0, joined: 1 },
  ...over,
});

const outcomeGroup = () => screen.queryByRole("group", { name: "Filter by outcome" });

describe("RequirementPipelineView outcome bucket (T-2493, D-22493)", () => {
  beforeEach(() => {
    installDomPolyfills();
    vi.clearAllMocks();
    mocks.params = {};
    mocks.requirement = requirement();
    mocks.page = { items: [], total: 0 };
  });
  afterEach(cleanup);

  it("without ?outcome asks for every candidate and marks Any outcome", () => {
    render(<RequirementPipelineView id="r1" />);
    expect(mocks.pipeline).toHaveBeenLastCalledWith("r1", undefined, 1, undefined);
    const any = within(outcomeGroup() as HTMLElement).getByRole("button", { name: "Any outcome" });
    expect(any.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("No candidates yet")).toBeTruthy();
  });

  it("an archived job has no outcome counts and ignores ?outcome, so its history shows (T-2508)", () => {
    mocks.requirement = requirement({ archivedAt: "2026-11-28T08:47:50Z", counts: { aligned: 0, selected: 0, rejected: 0, joined: 0 } });
    mocks.params = { outcome: "joined" };
    render(<RequirementPipelineView id="r1" />);
    expect(outcomeGroup()).toBeNull();
    expect(mocks.pipeline).toHaveBeenLastCalledWith("r1", undefined, 1, undefined);
  });

  it("calls a Recruiter's list Your candidates, like the counts (T-2508)", () => {
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByRole("heading", { name: "Your candidates" })).toBeTruthy();
  });

  it.each(["aligned", "selected", "rejected", "joined"] as const)("reads ?outcome=%s and asks the API for that bucket", (outcome) => {
    mocks.params = { outcome };
    render(<RequirementPipelineView id="r1" />);
    expect(mocks.pipeline).toHaveBeenLastCalledWith("r1", undefined, 1, outcome);
  });

  it("ignores an unknown outcome", () => {
    mocks.params = { outcome: "hired" };
    render(<RequirementPipelineView id="r1" />);
    expect(mocks.pipeline).toHaveBeenLastCalledWith("r1", undefined, 1, undefined);
  });

  it("shows the four counts as chips, disables an empty one and marks the open bucket", () => {
    mocks.params = { outcome: "selected" };
    render(<RequirementPipelineView id="r1" />);
    const buttons = within(outcomeGroup() as HTMLElement).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Any outcome", "Aligned5", "Selected2", "Rejected0", "Joined1"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false", "true", "false", "false"]);
    expect(buttons.map((b) => (b as HTMLButtonElement).disabled)).toEqual([false, false, false, true, false]);
  });

  it("choosing a bucket sets ?outcome and resets the page; Any outcome clears it", () => {
    mocks.params = { outcome: "joined" };
    render(<RequirementPipelineView id="r1" />);
    const group = outcomeGroup() as HTMLElement;
    fireEvent.click(within(group).getByRole("button", { name: /^Aligned/ }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ outcome: "aligned", page: null });
    fireEvent.click(within(group).getByRole("button", { name: "Any outcome" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ outcome: null, page: null });
  });

  it("an empty bucket says so and points to another outcome", () => {
    mocks.params = { outcome: "joined" };
    render(<RequirementPipelineView id="r1" />);
    expect(screen.getByText("No joined candidates")).toBeTruthy();
    expect(screen.getByText("Choose another outcome, or Any outcome.")).toBeTruthy();
  });

  it("a stage inside a bucket keeps the stage message", () => {
    mocks.params = { outcome: "rejected", stage: "DROPPED" };
    render(<RequirementPipelineView id="r1" />);
    expect(mocks.pipeline).toHaveBeenLastCalledWith("r1", "DROPPED", 1, "rejected");
    expect(screen.getByText("No candidates at DROPPED")).toBeTruthy();
  });

  it("draws no outcome chips when the API sent no counts", () => {
    mocks.requirement = requirement({ counts: undefined });
    render(<RequirementPipelineView id="r1" />);
    expect(outcomeGroup()).toBeNull();
  });
});
