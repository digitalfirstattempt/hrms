// @vitest-environment jsdom
import { STAGES, STAGE_LABEL, defaultStageRule, type BoardColumn, type PipelineStageRule, type Stage } from "@fa/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DRAG_TYPE } from "./submission-card";

const mocks = vi.hoisted(() => ({
  rules: undefined as unknown,
  useStageColumn: vi.fn(),
  items: [] as unknown[],
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/pipeline-config", () => ({
  usePipelineConfig: () => ({ data: mocks.rules ? { items: mocks.rules } : undefined }),
  useStageName: () => (stage: Stage) => STAGE_LABEL[stage],
}));
vi.mock("./queries", () => ({
  useStageColumn: (...args: unknown[]) => {
    mocks.useStageColumn(...args);
    return {
      data: { pages: [{ items: mocks.items, total: mocks.items.length, page: 1, pageSize: 25 }] },
      error: null,
      isPending: false,
      hasNextPage: false,
      fetchNextPage: vi.fn(),
      isFetchingNextPage: false,
      refetch: vi.fn(),
    };
  },
}));

import { StageColumn } from "./stage-column";

const BASE: BoardColumn = { stage: "SCREENING", customStageId: null, label: "Screening" };
const HR: BoardColumn = { stage: "SCREENING", customStageId: "c3", label: "HR call" };

const card = (extra: Record<string, unknown> = {}) => ({
  id: "s1",
  stage: "SCREENING",
  status: null,
  customStage: null,
  pendingRequest: null,
  stageSince: "2026-12-10T05:00:00Z",
  owner: { id: "u1", name: "Deepa" },
  candidate: { id: "c", code: 7, name: "Deepa Rao" },
  requirement: { id: "q", code: 3, title: "Cook", client: { id: "cl", code: 1, name: "Deepa Foods" } },
  ...extra,
});

function renderColumn(column: BoardColumn, onDropHere = vi.fn()) {
  render(
    <StageColumn
      column={column}
      columns={[BASE, HR]}
      q="dee"
      candidateId={undefined}
      status="TELEPHONIC_DONE"
      origin="STAFF"
      onOpen={vi.fn()}
      onMove={vi.fn()}
      onDragStart={vi.fn()}
      onDropHere={onDropHere}
    />,
  );
  return onDropHere;
}

const drop = (el: Element) => fireEvent.drop(el, { dataTransfer: { types: [DRAG_TYPE], dropEffect: "" } });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.rules = undefined;
  mocks.items = [];
});
afterEach(cleanup);

describe("StageColumn (T-2456a)", () => {
  it("asks a base column for the stage's cards outside any custom stage", () => {
    renderColumn(BASE);
    expect(mocks.useStageColumn).toHaveBeenCalledWith("SCREENING", "none", "dee", undefined, "TELEPHONIC_DONE", "STAFF");
    expect(screen.getByRole("heading", { name: "Screening" })).toBeTruthy();
    expect(screen.queryByText(/^in /)).toBeNull();
  });

  it("asks a custom column for its own cards and names its stage", () => {
    renderColumn(HR);
    expect(mocks.useStageColumn).toHaveBeenCalledWith("SCREENING", "c3", "dee", undefined, "TELEPHONIC_DONE", "STAFF");
    expect(screen.getByRole("region", { name: "HR call" })).toBeTruthy();
    expect(screen.getByText("in Screening")).toBeTruthy();
  });

  it("takes a dropped card", () => {
    const onDrop = renderColumn(HR);
    drop(screen.getByRole("region", { name: "HR call" }));
    expect(onDrop).toHaveBeenCalled();
  });

  it("refuses a drop on a custom column of a switched-off stage", () => {
    mocks.rules = STAGES.map((stage): PipelineStageRule => ({ ...defaultStageRule(stage), enabled: stage !== "SCREENING" }));
    const onDrop = renderColumn(HR);
    expect(screen.getByText("(off)")).toBeTruthy();
    drop(screen.getByRole("region", { name: "HR call" }));
    expect(onDrop).not.toHaveBeenCalled();
  });

  it("a card shows its custom stage and its status", () => {
    mocks.items = [card({ customStage: { id: "c3", label: "HR call" }, status: "TELEPHONIC_DONE" })];
    renderColumn(HR);
    const item = screen.getByRole("listitem");
    expect(item.textContent).toContain("HR call");
    expect(item.textContent).toContain("Telephonic done");
  });

  it("a card in the base column shows no custom stage", () => {
    mocks.items = [card()];
    renderColumn(BASE);
    expect(screen.getByRole("listitem").textContent).not.toContain("HR call");
  });
});
