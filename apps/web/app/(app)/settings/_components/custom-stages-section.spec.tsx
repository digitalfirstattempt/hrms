// @vitest-environment jsdom
import { STAGE_LABEL, type Stage } from "@fa/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  role: "BOSS",
  list: { data: undefined as unknown, error: null as unknown, isPending: false, refetch: vi.fn() },
  archive: { mutate: vi.fn(), isPending: false },
  reorder: { mutate: vi.fn(), isPending: false },
  dialog: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/pipeline-config", () => ({
  useCustomStages: () => mocks.list,
  useStageName: () => (stage: Stage) => STAGE_LABEL[stage],
}));
vi.mock("./pipeline-config-queries", () => ({ useArchiveCustomStage: () => mocks.archive, useReorderCustomStages: () => mocks.reorder }));
vi.mock("./custom-stage-dialog", () => ({
  CustomStageDialog: (props: { open: boolean; stage: { id: string } | null; kind: string }) => {
    mocks.dialog(props);
    return props.open ? <div data-testid="stage-dialog">{props.stage ? `rename:${props.stage.id}` : `add:${props.kind}`}</div> : null;
  },
}));

import { CustomStagesSection } from "./custom-stages-section";

const c = (id: string, kind: Stage, label: string, position: number) => ({ id, kind, label, position });
const ITEMS = [c("b", "INTERVIEW_SCHEDULED", "Client round 2", 1), c("a", "INTERVIEW_SCHEDULED", "Client round 1", 0), c("x", "SCREENING", "HR call", 0), c("y", "INTERVIEW_SCHEDULED", "Final", 2)];

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
  mocks.list = { data: { items: ITEMS }, error: null, isPending: false, refetch: vi.fn() };
});
afterEach(cleanup);

describe("CustomStagesSection (T-2456a)", () => {
  it("renders nothing for anyone but the Owner", () => {
    for (const role of ["MANAGER", "TL", "RECRUITER", "ACCOUNTS"]) {
      mocks.role = role;
      const { container, unmount } = render(<CustomStagesSection />);
      expect(container.innerHTML, role).toBe("");
      unmount();
    }
  });

  it("groups the custom stages by fixed stage in board order and shows the cap", () => {
    render(<CustomStagesSection />);
    expect(screen.getByText("4/30 custom stages used")).toBeTruthy();
    const lists = screen.getAllByRole("list");
    expect(lists.map((l) => l.getAttribute("aria-label"))).toEqual(["Custom stages in Screening", "Custom stages in Interview scheduled"]);
    expect(within(lists[1]!).getAllByRole("listitem").map((li) => li.querySelector("p")?.textContent)).toEqual(["Client round 1", "Client round 2", "Final"]);
  });

  it("moves a stage up and down within its stage, the edges disabled", () => {
    render(<CustomStagesSection />);
    expect((screen.getByRole("button", { name: "Move Client round 1 up" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move Final down" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move HR call up" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move HR call down" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Move Client round 2 up" }));
    expect(mocks.reorder.mutate.mock.calls[0][0]).toEqual({ kind: "INTERVIEW_SCHEDULED", ids: ["b", "a", "y"] });
    fireEvent.click(screen.getByRole("button", { name: "Move Client round 2 down" }));
    expect(mocks.reorder.mutate.mock.calls[1][0]).toEqual({ kind: "INTERVIEW_SCHEDULED", ids: ["a", "y", "b"] });
  });

  it("opens the add dialog and the rename dialog", () => {
    render(<CustomStagesSection />);
    fireEvent.click(screen.getByRole("button", { name: /Add custom stage/ }));
    expect(screen.getByTestId("stage-dialog").textContent).toBe("add:INTERESTED");
    cleanup();
    render(<CustomStagesSection />);
    fireEvent.click(screen.getByRole("button", { name: "Rename HR call" }));
    expect(screen.getByTestId("stage-dialog").textContent).toBe("rename:x");
  });

  it("disables Add at the cap and says so", () => {
    mocks.list = { ...mocks.list, data: { items: Array.from({ length: 30 }, (_, i) => c(`s${i}`, "SCREENING", `S${i}`, i)) } };
    render(<CustomStagesSection />);
    expect((screen.getByRole("button", { name: /Add custom stage/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/30\/30 custom stages used · Archive one to add another./)).toBeTruthy();
  });

  it("archives after the confirm", () => {
    mocks.archive.mutate.mockImplementation((_id: string, opts: { onSuccess: () => void }) => opts.onSuccess());
    render(<CustomStagesSection />);
    fireEvent.click(screen.getByRole("button", { name: "Archive HR call" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(mocks.archive.mutate.mock.calls[0][0]).toBe("x");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the API's sentence when the stage is still in use (409)", () => {
    const sentence = "2 candidates are in HR call. Move them out first.";
    mocks.archive.mutate.mockImplementation((_id: string, opts: { onError: (e: unknown) => void }) =>
      opts.onError(new ApiError(409, [sentence], "CUSTOM_STAGE_IN_USE")),
    );
    render(<CustomStagesSection />);
    fireEvent.click(screen.getByRole("button", { name: "Archive HR call" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it("shows the empty, loading and error states", () => {
    mocks.list = { ...mocks.list, data: { items: [] } };
    const first = render(<CustomStagesSection />);
    expect(screen.getByText(/No custom stages yet/)).toBeTruthy();
    expect(screen.getByText("0/30 custom stages used")).toBeTruthy();
    first.unmount();
    mocks.list = { ...mocks.list, data: undefined, isPending: true };
    const second = render(<CustomStagesSection />);
    expect(second.container.querySelector("[aria-busy='true']")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Add custom stage/ }) as HTMLButtonElement).disabled).toBe(true);
    second.unmount();
    mocks.list = { ...mocks.list, data: undefined, isPending: false, error: new Error("boom") };
    render(<CustomStagesSection />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.list.refetch).toHaveBeenCalled();
  });
});
