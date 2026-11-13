// @vitest-environment jsdom
import { STAGES } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PipelineView } from "./pipeline-view";

const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const candidates = vi.hoisted(() => ({ useCandidate: vi.fn() }));
const nav = vi.hoisted(() => ({ replace: vi.fn(), params: new URLSearchParams() }));
const columns = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@/lib/session", () => session);
vi.mock("../../_components/queries", () => candidates);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/candidates/pipeline",
  useSearchParams: () => nav.params,
}));

type Sub = { id: string; stage: string };
type ColumnProps = {
  stage: string;
  q: string | undefined;
  candidateId: string | undefined;
  onOpen: (s: Sub) => void;
  onMove: (s: Sub, to: string) => void;
  onDragStart: (s: Sub) => void;
  onDropHere: () => void;
};
vi.mock("./stage-column", () => ({
  StageColumn: (props: ColumnProps) => {
    columns.props.push(props as unknown as Record<string, unknown>);
    const s = { id: `sub-${props.stage}`, stage: props.stage };
    return (
      <section aria-label={`column ${props.stage}`}>
        <button type="button" onClick={() => props.onOpen(s)}>{`open ${props.stage}`}</button>
        <button type="button" onClick={() => props.onMove(s, STAGES[0])}>{`move ${props.stage}`}</button>
        <button type="button" onClick={() => props.onDragStart(s)}>{`drag ${props.stage}`}</button>
        <button type="button" onClick={props.onDropHere}>{`drop ${props.stage}`}</button>
      </section>
    );
  },
}));
vi.mock("./add-submission-sheet", () => ({
  AddSubmissionSheet: ({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: (s: { id: string }) => void }) =>
    open ? (
      <div role="dialog" aria-label="add sheet">
        <button type="button" onClick={() => onSaved({ id: "saved-1" })}>
          Saved
        </button>
        <button type="button" onClick={() => onOpenChange(false)}>
          Close add
        </button>
      </div>
    ) : null,
}));
vi.mock("./submission-sheet", () => ({
  SubmissionSheet: ({ submissionId, onOpenChange, onMove }: { submissionId: string | null; onOpenChange: (o: boolean) => void; onMove: (s: Sub) => void }) =>
    submissionId ? (
      <div role="dialog" aria-label="detail sheet">
        {`detail ${submissionId}`}
        <button type="button" onClick={() => onOpenChange(false)}>
          Close detail
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          Keep detail
        </button>
        <button type="button" onClick={() => onMove({ id: submissionId, stage: STAGES[0] })}>
          Move from detail at first stage
        </button>
        <button type="button" onClick={() => onMove({ id: submissionId, stage: STAGES[1] })}>
          Move from detail at second stage
        </button>
      </div>
    ) : null,
}));
vi.mock("./move-dialog", () => ({
  MoveDialog: ({ request, onOpenChange }: { request: { submission: Sub; to: string } | null; onOpenChange: (o: boolean) => void }) =>
    request ? (
      <div role="dialog" aria-label="move dialog">
        {`move ${request.submission.id} to ${request.to}`}
        <button type="button" onClick={() => onOpenChange(false)}>
          Close move
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          Keep move
        </button>
      </div>
    ) : null,
}));

const UUID = "123e4567-e89b-12d3-a456-426614174000";

function setup(role = "MANAGER", search = "") {
  nav.params = new URLSearchParams(search);
  session.useCurrentUser.mockReturnValue({ id: "me", role });
  columns.props = [];
  render(<PipelineView />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  nav.replace.mockReset();
  candidates.useCandidate.mockReset();
  candidates.useCandidate.mockReturnValue({ data: { name: "Deepa" } });
});
afterEach(cleanup);

describe("PipelineView access", () => {
  it("tells a role without Candidates it has no access, with no board", () => {
    setup("ACCOUNTS");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Pipeline" })).toBeNull();
  });
});

describe("PipelineView board", () => {
  it("shows one column per stage in order, with no filters by default", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Pipeline" })).toBeTruthy();
    const stages = columns.props.map((p) => p.stage);
    expect(stages.slice(0, STAGES.length)).toEqual([...STAGES]);
    expect(columns.props[0]).toMatchObject({ q: undefined, candidateId: undefined });
    expect(screen.queryByText("Showing only")).toBeNull();
  });

  it("passes the search from the URL to every column", () => {
    setup("MANAGER", "q=deepa");
    expect(columns.props.every((p) => p.q === "deepa")).toBe(true);
  });

  it("puts a typed search in the URL", async () => {
    const user = setup();
    await user.type(screen.getByLabelText("Search the pipeline"), " Deepa {Enter}");
    expect(nav.replace).toHaveBeenCalledWith("/candidates/pipeline?q=Deepa", { scroll: false });
  });
});

describe("PipelineView single-candidate filter", () => {
  it("filters every column to the candidate in the URL and names them", () => {
    setup("MANAGER", `candidate=${UUID}`);
    expect(columns.props.every((p) => p.candidateId === UUID)).toBe(true);
    expect(candidates.useCandidate).toHaveBeenCalledWith(UUID);
    expect(screen.getByText("Showing only")).toBeTruthy();
    expect(screen.getByText("Deepa")).toBeTruthy();
  });

  it("falls back to 'this candidate' until the name loads", () => {
    candidates.useCandidate.mockReturnValue({ data: undefined });
    setup("MANAGER", `candidate=${UUID}`);
    expect(screen.getByText("this candidate")).toBeTruthy();
  });

  it("ignores a candidate that is not an id", () => {
    setup("MANAGER", "candidate=not-a-uuid");
    expect(columns.props.every((p) => p.candidateId === undefined)).toBe(true);
    expect(screen.queryByText("Showing only")).toBeNull();
  });

  it("shows everyone again by clearing the candidate from the URL", async () => {
    const user = setup("MANAGER", `candidate=${UUID}&q=deepa`);
    await user.click(screen.getByRole("button", { name: "Show everyone" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/pipeline?q=deepa", { scroll: false });
  });
});

describe("PipelineView opening, adding and moving", () => {
  it("opens a card's detail", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: `open ${STAGES[2]}` }));
    expect(screen.getByText(`detail sub-${STAGES[2]}`)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep detail" }));
    expect(screen.getByText(`detail sub-${STAGES[2]}`)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close detail" }));
    expect(screen.queryByText(/detail sub-/)).toBeNull();
  });

  it("opens the add sheet, and shows the saved candidate's detail after saving", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    expect(screen.getByRole("dialog", { name: "add sheet" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Saved" }));
    expect(screen.queryByRole("dialog", { name: "add sheet" })).toBeNull();
    expect(screen.getByText("detail saved-1")).toBeTruthy();
  });

  it("closes the add sheet without opening a detail", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add to pipeline" }));
    await user.click(screen.getByRole("button", { name: "Close add" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks to move a card from its menu", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: `move ${STAGES[3]}` }));
    expect(screen.getByText(`move sub-${STAGES[3]} to ${STAGES[0]}`)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep move" }));
    expect(screen.getByRole("dialog", { name: "move dialog" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close move" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("moves a dragged card to the column it is dropped on", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: `drag ${STAGES[1]}` }));
    await user.click(screen.getByRole("button", { name: `drop ${STAGES[4]}` }));
    expect(screen.getByText(`move sub-${STAGES[1]} to ${STAGES[4]}`)).toBeTruthy();
  });

  it("does nothing for a drop on the card's own column", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: `drag ${STAGES[1]}` }));
    await user.click(screen.getByRole("button", { name: `drop ${STAGES[1]}` }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does nothing for a drop with no card being dragged, and forgets a drag after one drop", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: `drop ${STAGES[4]}` }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: `drag ${STAGES[1]}` }));
    await user.click(screen.getByRole("button", { name: `drop ${STAGES[4]}` }));
    await user.click(screen.getByRole("button", { name: "Close move" }));
    await user.click(screen.getByRole("button", { name: `drop ${STAGES[5]}` }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts a move from the detail sheet toward the first other stage", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: `open ${STAGES[2]}` }));
    await user.click(screen.getByRole("button", { name: "Move from detail at first stage" }));
    expect(screen.getByText(`move sub-${STAGES[2]} to ${STAGES[1]}`)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close move" }));
    await user.click(screen.getByRole("button", { name: "Move from detail at second stage" }));
    expect(screen.getByText(`move sub-${STAGES[2]} to ${STAGES[0]}`)).toBeTruthy();
  });
});
