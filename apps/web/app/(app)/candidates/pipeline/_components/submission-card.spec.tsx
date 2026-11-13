// @vitest-environment jsdom
import { STAGES, STAGE_LABEL } from "@fa/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Submission } from "./queries";
import { DRAG_TYPE, SubmissionCard } from "./submission-card";

const config = vi.hoisted(() => ({ useStageName: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => config);

const submission = (over: Record<string, unknown> = {}) =>
  ({
    id: "s1",
    stage: STAGES[1],
    stageSince: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    owner: { id: "o1", name: "Deepa Owner" },
    candidate: { id: "c1", name: "Deepa", code: 12, currentCompany: null },
    requirement: { id: "q1", title: "Backend engineer", code: 4, client: { name: "Deepa Textiles" } },
    pendingRequest: null,
    ...over,
  }) as unknown as Submission;

function setup(s: Submission) {
  const onOpen = vi.fn();
  const onMove = vi.fn();
  const onDragStart = vi.fn();
  render(
    <ul>
      <SubmissionCard submission={s} onOpen={onOpen} onMove={onMove} onDragStart={onDragStart} />
    </ul>,
  );
  return { user: userEvent.setup(), onOpen, onMove, onDragStart };
}

beforeEach(() => {
  installDomPolyfills();
  config.useStageName.mockReturnValue((s: keyof typeof STAGE_LABEL) => STAGE_LABEL[s]);
});
afterEach(cleanup);

describe("SubmissionCard", () => {
  it("shows the candidate, codes, requirement, client, owner and age", () => {
    setup(submission());
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByText("CAND-0012")).toBeTruthy();
    expect(screen.getByText("Backend engineer")).toBeTruthy();
    expect(screen.getByText("Deepa Textiles", { exact: false })).toBeTruthy();
    expect(screen.getByText(/Deepa Owner/)).toBeTruthy();
    expect(screen.queryByText(/Pending approval/)).toBeNull();
  });

  it("opens the detail when the name is clicked", async () => {
    const { user, onOpen } = setup(submission());
    await user.click(screen.getByText("Deepa"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("flags a request waiting for approval with the stage asked for", () => {
    setup(submission({ pendingRequest: { toStage: "SELECTED" } }));
    expect(screen.getByText(`Pending approval · ${STAGE_LABEL.SELECTED}`)).toBeTruthy();
  });

  it("lists every other stage in the Move menu and reports the pick", async () => {
    const { user, onMove } = setup(submission());
    await user.click(screen.getByRole("button", { name: "Move Deepa to another stage" }));
    const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toEqual(STAGES.filter((s) => s !== STAGES[1]).map((s) => STAGE_LABEL[s]));
    await user.click(screen.getByRole("menuitem", { name: STAGE_LABEL.DROPPED }));
    expect(onMove).toHaveBeenCalledWith("DROPPED");
  });

  it("carries its id in the drag data and tells the board a drag started", () => {
    const { onDragStart } = setup(submission());
    const setData = vi.fn();
    const dataTransfer = { setData, effectAllowed: "" };
    fireEvent.dragStart(screen.getByRole("listitem"), { dataTransfer });
    expect(setData).toHaveBeenCalledWith(DRAG_TYPE, "s1");
    expect(dataTransfer.effectAllowed).toBe("move");
    expect(onDragStart).toHaveBeenCalledTimes(1);
  });
});
