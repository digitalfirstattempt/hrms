// @vitest-environment jsdom
import { STAGE_LABEL, type Stage } from "@fa/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  create: { mutate: vi.fn(), reset: vi.fn(), error: null as unknown, isPending: false },
  rename: { mutate: vi.fn(), reset: vi.fn(), error: null as unknown, isPending: false },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: Stage) => STAGE_LABEL[stage] }));
vi.mock("./pipeline-config-queries", () => ({ useCreateCustomStage: () => mocks.create, useRenameCustomStage: () => mocks.rename }));

import { CustomStageDialog } from "./custom-stage-dialog";

const STAGE = { id: "c1", kind: "INTERVIEW_SCHEDULED" as const, label: "Client round 2", position: 0 };

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.create.error = null;
  mocks.create.isPending = false;
});
afterEach(cleanup);

describe("CustomStageDialog (T-2456a)", () => {
  it("adds a stage inside the picked fixed stage with the trimmed name, then closes", () => {
    const onOpenChange = vi.fn();
    mocks.create.mutate.mockImplementation((_body: unknown, opts: { onSuccess: () => void }) => opts.onSuccess());
    render(<CustomStageDialog open stage={null} kind="INTERESTED" onOpenChange={onOpenChange} />);
    expect((screen.getByLabelText("Inside stage") as HTMLSelectElement).value).toBe("INTERESTED");
    expect(screen.getAllByRole("option")).toHaveLength(8);
    fireEvent.change(screen.getByLabelText("Inside stage"), { target: { value: "INTERVIEW_SCHEDULED" } });
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "  Client round 2 " } });
    fireEvent.click(screen.getByRole("button", { name: "Add stage" }));
    expect(mocks.create.mutate.mock.calls[0][0]).toEqual({ kind: "INTERVIEW_SCHEDULED", label: "Client round 2" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("asks for a name and sends nothing without one", () => {
    render(<CustomStageDialog open stage={null} kind="INTERESTED" onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Add stage" }));
    expect(screen.getByText("Enter a name for the stage.")).toBeTruthy();
    expect(mocks.create.mutate).not.toHaveBeenCalled();
  });

  it("renames with the stage fixed", () => {
    render(<CustomStageDialog open stage={STAGE} kind="INTERESTED" onOpenChange={vi.fn()} />);
    const kind = screen.getByLabelText("Inside stage") as HTMLSelectElement;
    expect(kind.value).toBe("INTERVIEW_SCHEDULED");
    expect(kind.disabled).toBe(true);
    expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe("Client round 2");
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Client round 3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.rename.mutate.mock.calls[0][0]).toEqual({ id: "c1", label: "Client round 3" });
    expect(mocks.create.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's duplicate-name sentence and clears it on typing", () => {
    const sentence = "Interview scheduled already has a stage called Client round 2.";
    mocks.create.error = new ApiError(409, [sentence]);
    render(<CustomStageDialog open stage={null} kind="INTERESTED" onOpenChange={vi.fn()} />);
    expect(screen.getByText(sentence)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "x" } });
    expect(mocks.create.reset).toHaveBeenCalled();
  });

  it("disables the button while saving", () => {
    mocks.create.isPending = true;
    render(<CustomStageDialog open stage={null} kind="INTERESTED" onOpenChange={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("renders nothing while closed", () => {
    render(<CustomStageDialog open={false} stage={null} kind="INTERESTED" onOpenChange={vi.fn()} />);
    expect(screen.queryByLabelText(/Name/)).toBeNull();
  });
});
