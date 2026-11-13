// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { LeaderboardRow, TeamRow } from "./queries";
import { TargetSheet } from "./target-sheet";
import { TeamTargetSheet } from "./team-target-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useSetTarget: vi.fn(), useSetTeamTarget: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let setTarget: Mutation;
let setTeam: Mutation;
const onOpenChange = vi.fn();

const row = { userId: "u1", name: "Deepa", submissionsTarget: 20, joiningsTarget: 4, dailySubmissionsTarget: 2, dailyJoiningsTarget: 1 } as unknown as LeaderboardRow;
const team = { teamLead: { id: "t1", name: "Asha" }, submissionsTarget: 50, joiningsTarget: 10 } as unknown as TeamRow;

const set = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  setTarget = { mutate: vi.fn(), isPending: false, error: null };
  setTeam = { mutate: vi.fn(), isPending: false, error: null };
  q.useSetTarget.mockReturnValue(setTarget);
  q.useSetTeamTarget.mockReturnValue(setTeam);
});
afterEach(cleanup);

describe("TargetSheet", () => {
  it("renders nothing without a row", () => {
    render(<TargetSheet row={null} month="2026-10" onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the person and month and starts from their current targets", () => {
    render(<TargetSheet row={row} month="2026-10" onOpenChange={onOpenChange} />);
    expect(screen.getByText("Deepa, October 2026")).toBeTruthy();
    expect((screen.getByLabelText("Submissions target") as HTMLInputElement).value).toBe("20");
    expect((screen.getByLabelText("Joinings target") as HTMLInputElement).value).toBe("4");
    expect((screen.getByLabelText("Daily submissions target") as HTMLInputElement).value).toBe("2");
    expect((screen.getByLabelText("Daily joinings target") as HTMLInputElement).value).toBe("1");
  });

  it("saves the exact numbers, then toasts and closes", () => {
    render(<TargetSheet row={row} month="2026-10" onOpenChange={onOpenChange} />);
    set("Submissions target", "30");
    set("Joinings target", "6");
    fireEvent.click(screen.getByRole("button", { name: "Save targets" }));
    const [body, opts] = setTarget.mutate.mock.calls[0];
    expect(body).toEqual({ userId: "u1", month: "2026-10", submissionsTarget: 30, joiningsTarget: 6, dailySubmissionsTarget: 2, dailyJoiningsTarget: 1 });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Targets saved for Deepa.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("treats an empty box as no target (0)", () => {
    render(<TargetSheet row={row} month="2026-10" onOpenChange={onOpenChange} />);
    set("Submissions target", "");
    set("Daily joinings target", "");
    fireEvent.click(screen.getByRole("button", { name: "Save targets" }));
    expect(setTarget.mutate.mock.calls[0][0]).toMatchObject({ submissionsTarget: 0, dailyJoiningsTarget: 0 });
  });

  it("shows the API's 400 and a busy button", () => {
    setTarget.error = new ApiError(400, ["Joinings target cannot be more than submissions."]);
    setTarget.isPending = true;
    render(<TargetSheet row={row} month="2026-10" onOpenChange={onOpenChange} />);
    expect(screen.getByText("Joinings target cannot be more than submissions.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes on Cancel without saving", () => {
    render(<TargetSheet row={row} month="2026-10" onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(setTarget.mutate).not.toHaveBeenCalled();
  });
});

describe("TeamTargetSheet", () => {
  it("renders nothing without a row", () => {
    render(<TeamTargetSheet row={null} month="2026-10" onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the team and saves the team's two numbers", () => {
    render(<TeamTargetSheet row={team} month="2026-10" onOpenChange={onOpenChange} />);
    expect(screen.getByText("Asha's team, October 2026")).toBeTruthy();
    set("Team submissions target", "60");
    set("Team joinings target", "");
    fireEvent.click(screen.getByRole("button", { name: "Save team target" }));
    const [body, opts] = setTeam.mutate.mock.calls[0];
    expect(body).toEqual({ teamLeadId: "t1", month: "2026-10", submissionsTarget: 60, joiningsTarget: 0 });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Team target saved for Asha.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's 403 and closes on Cancel", () => {
    setTeam.error = new ApiError(403, ["Only the Owner and Managers set team targets."]);
    setTeam.isPending = true;
    render(<TeamTargetSheet row={team} month="2026-10" onOpenChange={onOpenChange} />);
    expect(screen.getByText("Only the Owner and Managers set team targets.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
