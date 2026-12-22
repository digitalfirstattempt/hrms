// @vitest-environment jsdom
import { STAGES, defaultStageRule, type BoardColumn, type PipelineStageRule, type Stage } from "@fa/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { MoveRequest } from "./move-dialog";
import type { Submission } from "./queries";

type ColumnProps = {
  column: BoardColumn;
  columns: readonly BoardColumn[];
  status?: string;
  onDragStart: (s: Submission) => void;
  onDropHere: () => void;
  onMove: (s: Submission, to: Stage, customStageId?: string | null) => void;
};

const mocks = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  rules: undefined as unknown,
  custom: { data: undefined as unknown, error: null as unknown, isPending: false, refetch: vi.fn() },
  columns: [] as ColumnProps[],
  moving: null as MoveRequest | null,
  candidate: { data: undefined as { name: string } | undefined, isError: false },
  partnerName: vi.fn((_id: string, enabled: boolean) => ({ data: enabled ? "Deepa Partner" : undefined })),
}));

vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "MANAGER" }) }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: new URLSearchParams(mocks.params), setParams: vi.fn() }),
}));
vi.mock("@/lib/pipeline-config", () => ({
  usePipelineConfig: () => ({ data: mocks.rules ? { items: mocks.rules } : undefined }),
  useCustomStages: () => mocks.custom,
}));
vi.mock("@/components/patterns/page-header", () => ({ PageHeader: () => null }));
vi.mock("../../_components/view-switch", () => ({ ViewSwitch: () => null }));
vi.mock("../../_components/queries", () => ({ useCandidate: () => mocks.candidate }));
vi.mock("./queries", () => ({ usePartnerCandidateName: mocks.partnerName }));
vi.mock("./add-submission-sheet", () => ({ AddSubmissionSheet: () => null }));
vi.mock("./submission-sheet", () => ({ SubmissionSheet: () => null }));
vi.mock("./move-dialog", () => ({
  MoveDialog: ({ request }: { request: MoveRequest | null }) => {
    mocks.moving = request;
    return null;
  },
}));
vi.mock("./stage-column", () => ({
  StageColumn: (props: ColumnProps) => {
    mocks.columns.push(props);
    return <div data-testid="column">{props.column.label}</div>;
  },
}));

import { PipelineView } from "./pipeline-view";

const custom = (id: string, kind: Stage, label: string, position = 0) => ({ id, kind, label, position });
const sub = (stage: Stage, customStage: { id: string; label: string } | null = null) => ({ id: "s1", stage, customStage }) as unknown as Submission;

/** The last render's props of the column with this label. */
const column = (label: string) => mocks.columns.findLast((c) => c.column.label === label)!;
const labels = () => screen.getAllByTestId("column").map((c) => c.textContent);

function drag(from: Submission, onto: string) {
  act(() => {
    column(onto).onDragStart(from);
    column(onto).onDropHere();
  });
}

beforeEach(() => {
  installDomPolyfills();
  mocks.params = {};
  mocks.rules = undefined;
  mocks.columns = [];
  mocks.moving = null;
  mocks.candidate = { data: undefined, isError: false };
  mocks.custom = { data: { items: [custom("c1", "INTERVIEW_SCHEDULED", "Client round 2"), custom("c3", "SCREENING", "HR call")] }, error: null, isPending: false, refetch: vi.fn() };
});
afterEach(cleanup);

describe("PipelineView board columns (T-2456a)", () => {
  it("shows each stage then its custom stages", () => {
    render(<PipelineView />);
    expect(labels()).toEqual([
      "Interested",
      "CV submitted",
      "Screening",
      "HR call",
      "Interview scheduled",
      "Client round 2",
      "Interview completed",
      "Selected",
      "Joined",
      "Dropped",
    ]);
    expect(column("HR call").column).toEqual({ stage: "SCREENING", customStageId: "c3", label: "HR call" });
    expect(column("Screening").column.customStageId).toBeNull();
    expect(column("Screening").columns).toHaveLength(10);
  });

  it("hands a switched-off stage's base column over marked off, so it shows only while it holds candidates (T-2456c)", () => {
    mocks.rules = STAGES.map((stage): PipelineStageRule => ({ ...defaultStageRule(stage), enabled: stage !== "SCREENING" }));
    render(<PipelineView />);
    expect(labels()).toContain("Screening");
    expect(labels()).toContain("HR call");
    expect((column("Screening").column as { off?: boolean }).off).toBe(true);
    expect((column("HR call").column as { off?: boolean }).off).toBeUndefined();
  });

  it("the status filter keeps the columns of that status's stage", () => {
    mocks.params = { status: "TELEPHONIC_DONE" };
    render(<PipelineView />);
    expect(labels()).toEqual(["Screening", "HR call"]);
    expect(column("HR call").status).toBe("TELEPHONIC_DONE");
  });

  it("waits for the custom stages before asking for any column", () => {
    mocks.custom = { ...mocks.custom, data: undefined, isPending: true };
    const { container } = render(<PipelineView />);
    expect(screen.queryAllByTestId("column")).toHaveLength(0);
    expect(container.querySelector("[aria-busy='true']")).toBeTruthy();
  });

  it("shows the error with a retry when the custom stages fail to load", () => {
    mocks.custom = { ...mocks.custom, data: undefined, error: new Error("boom") };
    render(<PipelineView />);
    expect(screen.queryAllByTestId("column")).toHaveLength(0);
    act(() => screen.getByRole("button", { name: "Try again" }).click());
    expect(mocks.custom.refetch).toHaveBeenCalled();
  });
});

describe("PipelineView drag and drop (T-2456a)", () => {
  it("a drop on a custom column asks to move there with its id", () => {
    render(<PipelineView />);
    drag(sub("SCREENING"), "Client round 2");
    expect(mocks.moving).toMatchObject({ to: "INTERVIEW_SCHEDULED", customStageId: "c1" });
  });

  it("a drop on a base column sends null", () => {
    render(<PipelineView />);
    drag(sub("INTERVIEW_SCHEDULED", { id: "c1", label: "Client round 2" }), "Interview scheduled");
    expect(mocks.moving).toMatchObject({ to: "INTERVIEW_SCHEDULED", customStageId: null });
  });

  it("a drop on a custom column of the own stage is a column change", () => {
    render(<PipelineView />);
    drag(sub("SCREENING"), "HR call");
    expect(mocks.moving).toMatchObject({ to: "SCREENING", customStageId: "c3" });
  });

  it("a drop on the card's own column does nothing", () => {
    render(<PipelineView />);
    drag(sub("SCREENING", { id: "c3", label: "HR call" }), "HR call");
    expect(mocks.moving).toBeNull();
    drag(sub("SCREENING"), "Screening");
    expect(mocks.moving).toBeNull();
  });

  it("a drop with nothing dragged does nothing", () => {
    render(<PipelineView />);
    act(() => column("HR call").onDropHere());
    expect(mocks.moving).toBeNull();
  });

  it("the card menu passes the column through", () => {
    render(<PipelineView />);
    act(() => column("Screening").onMove(sub("SCREENING"), "INTERVIEW_SCHEDULED", "c1"));
    expect(mocks.moving).toMatchObject({ to: "INTERVIEW_SCHEDULED", customStageId: "c1" });
  });
});

describe("the one-candidate filter's name", () => {
  const id = "367b6786-aaa2-4f80-a80d-8560a3a0a82d";

  it("shows the candidate's own name when the record opens", () => {
    mocks.params = { candidate: id, origin: "VENDOR" };
    mocks.candidate = { data: { name: "Deepa Own" }, isError: false };
    render(<PipelineView />);
    expect(screen.getByText("Deepa Own")).toBeTruthy();
    expect(mocks.partnerName).toHaveBeenLastCalledWith(id, false);
  });

  it("takes the name from the partner application when the caller may not open the record", () => {
    mocks.params = { candidate: id, origin: "VENDOR" };
    mocks.candidate = { data: undefined, isError: true };
    render(<PipelineView />);
    expect(screen.getByText("Deepa Partner")).toBeTruthy();
  });

  it("does not look for a partner application on the staff board", () => {
    mocks.params = { candidate: id };
    mocks.candidate = { data: undefined, isError: true };
    render(<PipelineView />);
    expect(screen.getByText("this candidate")).toBeTruthy();
    expect(mocks.partnerName).toHaveBeenLastCalledWith(id, false);
  });
});
