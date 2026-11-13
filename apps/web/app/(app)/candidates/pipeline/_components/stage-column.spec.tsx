// @vitest-environment jsdom
import { STAGES, STAGE_LABEL } from "@fa/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { StageColumn } from "./stage-column";
import { DRAG_TYPE } from "./submission-card";

const queries = vi.hoisted(() => ({ useStageColumn: vi.fn() }));
const config = vi.hoisted(() => ({ usePipelineConfig: vi.fn(), useStageName: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/pipeline-config", () => config);

const STAGE = STAGES[2];

const sub = (id: string, name: string) => ({
  id,
  stage: STAGE,
  stageSince: new Date().toISOString(),
  owner: { id: "o1", name: "Deepa Owner" },
  candidate: { id: `c-${id}`, name, code: 1, currentCompany: null },
  requirement: { id: "q1", title: "Backend engineer", code: 4, client: { name: "Deepa Textiles" } },
  pendingRequest: null,
});

type State = { pages?: unknown[][]; total?: number; error?: unknown; isPending?: boolean; hasNextPage?: boolean; isFetchingNextPage?: boolean };
const fetchNextPage = vi.fn();
const refetch = vi.fn();

function setup(state: State = {}, rules?: unknown[]) {
  queries.useStageColumn.mockReturnValue({
    data: state.pages ? { pages: state.pages.map((items, i) => ({ items, total: state.total ?? items.length, page: i + 1, pageSize: 25 })) } : undefined,
    error: state.error ?? null,
    isPending: state.isPending ?? false,
    hasNextPage: state.hasNextPage ?? false,
    isFetchingNextPage: state.isFetchingNextPage ?? false,
    fetchNextPage,
    refetch,
  });
  config.usePipelineConfig.mockReturnValue({ data: rules ? { items: rules } : undefined });
  const handlers = { onOpen: vi.fn(), onMove: vi.fn(), onDragStart: vi.fn(), onDropHere: vi.fn() };
  render(<StageColumn stage={STAGE} q="deepa" candidateId="c1" {...handlers} />);
  return { user: userEvent.setup(), ...handlers };
}

const dragData = (types: string[]) => ({ dataTransfer: { types, dropEffect: "" } });

beforeEach(() => {
  installDomPolyfills();
  fetchNextPage.mockReset();
  refetch.mockReset();
  queries.useStageColumn.mockReset();
  config.useStageName.mockReturnValue((s: keyof typeof STAGE_LABEL) => STAGE_LABEL[s]);
});
afterEach(cleanup);

describe("StageColumn", () => {
  it("asks for its stage with the search and candidate filter", () => {
    setup({ pages: [[]] });
    expect(queries.useStageColumn).toHaveBeenCalledWith(STAGE, "deepa", "c1");
  });

  it("names the stage and counts its candidates", () => {
    setup({ pages: [[sub("s1", "Deepa")]], total: 12 });
    expect(screen.getByRole("heading", { name: STAGE_LABEL[STAGE] })).toBeTruthy();
    expect(screen.getByText("12 candidates")).toBeTruthy();
    expect(screen.getByText("Deepa")).toBeTruthy();
  });

  it("says '1 candidate' for a single one", () => {
    setup({ pages: [[sub("s1", "Deepa")]], total: 1 });
    expect(screen.getByText("1 candidate")).toBeTruthy();
  });

  it("uses the agency's name for the stage and marks a switched-off stage", () => {
    setup({ pages: [[]] }, [{ stage: STAGE, label: "Phone screen", enabled: false }]);
    expect(screen.getByRole("heading", { name: "Phone screen" })).toBeTruthy();
    expect(screen.getByText("(off)")).toBeTruthy();
  });

  it("shows a skeleton while loading, with no empty note", () => {
    setup({ isPending: true });
    expect(screen.queryByText("No candidates here")).toBeNull();
    expect(screen.queryByText(/candidate$/)).toBeNull();
  });

  it("says no candidates here for an empty stage", () => {
    setup({ pages: [[]] });
    expect(screen.getByText("No candidates here")).toBeTruthy();
  });

  it("flattens every loaded page into one list", () => {
    setup({ pages: [[sub("s1", "Deepa One")], [sub("s2", "Deepa Two")]], total: 2 });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("opens a card and passes its move and drag up with the submission", async () => {
    const { user, onOpen, onMove, onDragStart } = setup({ pages: [[sub("s1", "Deepa")]] });
    await user.click(screen.getByText("Deepa"));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }));
    await user.click(screen.getByRole("button", { name: "Move Deepa to another stage" }));
    await user.click(screen.getByRole("menuitem", { name: STAGE_LABEL.DROPPED }));
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }), "DROPPED");
    fireEvent.dragStart(screen.getByRole("listitem"), { dataTransfer: { setData: vi.fn(), effectAllowed: "" } });
    expect(onDragStart).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }));
  });

  it("loads the next page with Show more, and shows Loading while it runs", async () => {
    const { user } = setup({ pages: [[sub("s1", "Deepa")]], hasNextPage: true });
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
    cleanup();
    setup({ pages: [[sub("s1", "Deepa")]], hasNextPage: true, isFetchingNextPage: true });
    expect(screen.getByRole("button", { name: "Loading…" })).toHaveProperty("disabled", true);
  });

  it("has no Show more on the last page", () => {
    setup({ pages: [[sub("s1", "Deepa")]] });
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("shows the API's sentence and a retry when the first load fails", async () => {
    const { user } = setup({ error: new ApiError(500, ["Column failed."]) });
    expect(screen.getByText("Column failed.")).toBeTruthy();
    expect(screen.queryByText("No candidates here")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the loaded cards and offers no retry when a later page fails", () => {
    setup({ pages: [[sub("s1", "Deepa")]], error: new ApiError(500, ["Next page failed."]), hasNextPage: true });
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByText("Next page failed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
  });
});

describe("Dropping a card on a column", () => {
  const column = () => screen.getByRole("region");

  it("accepts a submission drag, highlights, and reports the drop", () => {
    const { onDropHere } = setup({ pages: [[]] });
    const over = fireEvent.dragOver(column(), dragData([DRAG_TYPE]));
    expect(over).toBe(false);
    expect(column().className).toContain("border-primary");
    fireEvent.drop(column(), dragData([DRAG_TYPE]));
    expect(onDropHere).toHaveBeenCalledTimes(1);
    expect(column().className).not.toContain("border-primary");
  });

  it("clears the highlight when the drag leaves", () => {
    setup({ pages: [[]] });
    fireEvent.dragOver(column(), dragData([DRAG_TYPE]));
    fireEvent.dragLeave(column());
    expect(column().className).not.toContain("border-primary");
  });

  it("ignores a drag that is not a submission", () => {
    const { onDropHere } = setup({ pages: [[]] });
    expect(fireEvent.dragOver(column(), dragData(["text/plain"]))).toBe(true);
    fireEvent.drop(column(), dragData(["text/plain"]));
    expect(onDropHere).not.toHaveBeenCalled();
  });

  it("refuses a drop on a switched-off stage", () => {
    const { onDropHere } = setup({ pages: [[]] }, [{ stage: STAGE, label: "X", enabled: false }]);
    expect(fireEvent.dragOver(column(), dragData([DRAG_TYPE]))).toBe(true);
    fireEvent.drop(column(), dragData([DRAG_TYPE]));
    expect(onDropHere).not.toHaveBeenCalled();
  });
});
