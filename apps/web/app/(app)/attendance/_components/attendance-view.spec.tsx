// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import Page from "../page";
import { AttendanceView } from "./attendance-view";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/attendance",
  useSearchParams: () => nav.params,
}));
const session = vi.hoisted(() => ({ role: "RECRUITER" }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: session.role }) }));
vi.mock("./my-attendance", () => ({ MyAttendance: () => <div data-testid="mine" /> }));
vi.mock("./team-board", () => ({ TeamBoard: () => <div data-testid="team" /> }));
vi.mock("./presence-board", () => ({ PresenceBoard: () => <div data-testid="live" /> }));
vi.mock("./leave-list", () => ({ LeaveList: ({ lead }: { lead: boolean }) => <div data-testid="leave">{String(lead)}</div> }));
vi.mock("./leave-form-sheet", () => ({
  LeaveFormSheet: ({ open, onDone, onOpenChange }: { open: boolean; onDone: () => void; onOpenChange: (o: boolean) => void }) =>
    open ? (
      <div data-testid="leave-form">
        <button onClick={onDone}>done</button>
        <button onClick={() => onOpenChange(false)}>dismiss</button>
      </div>
    ) : null,
}));

const tabs = () => screen.getAllByRole("tab").map((t) => t.textContent);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  nav.params = new URLSearchParams();
  session.role = "RECRUITER";
});
afterEach(cleanup);

describe("AttendanceView", () => {
  it("gives a recruiter My attendance and Leave only", () => {
    render(<AttendanceView />);
    expect(tabs()).toEqual(["My attendance", "Leave"]);
    expect(screen.getByRole("heading", { name: "Attendance" })).toBeTruthy();
    expect(screen.getByTestId("mine")).toBeTruthy();
  });

  it.each(["TL", "MANAGER", "BOSS"])("gives a %s the Team and Live tabs", (role) => {
    session.role = role;
    render(<AttendanceView />);
    expect(tabs()).toEqual(["My attendance", "Team", "Live", "Leave"]);
  });

  it("opens the team board and live board for a lead from the URL", () => {
    session.role = "TL";
    nav.params = new URLSearchParams("tab=team");
    const { unmount } = render(<AttendanceView />);
    expect(screen.getByTestId("team")).toBeTruthy();
    unmount();
    nav.params = new URLSearchParams("tab=live");
    render(<AttendanceView />);
    expect(screen.getByTestId("live")).toBeTruthy();
  });

  it("sends a recruiter who types ?tab=team back to their own attendance", () => {
    nav.params = new URLSearchParams("tab=team");
    render(<AttendanceView />);
    expect(screen.getByTestId("mine")).toBeTruthy();
    expect(screen.queryByTestId("team")).toBeNull();
  });

  it("falls back to My attendance for an unknown tab", () => {
    nav.params = new URLSearchParams("tab=banana");
    render(<AttendanceView />);
    expect(screen.getByTestId("mine")).toBeTruthy();
  });

  it("tells the Leave tab whether the person is a lead", () => {
    nav.params = new URLSearchParams("tab=leave");
    const { unmount } = render(<AttendanceView />);
    expect(screen.getByTestId("leave").textContent).toBe("false");
    unmount();
    session.role = "MANAGER";
    render(<AttendanceView />);
    expect(screen.getByTestId("leave").textContent).toBe("true");
  });

  it("changes tab through the URL and clears the other list state", async () => {
    session.role = "TL";
    const user = userEvent.setup();
    render(<AttendanceView />);
    await user.click(screen.getByRole("tab", { name: "Team" }));
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=team", { scroll: false });
    nav.params = new URLSearchParams("tab=team&q=x&page=3&view=list&month=2026-10");
    cleanup();
    render(<AttendanceView />);
    await user.click(screen.getByRole("tab", { name: "My attendance" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/attendance", { scroll: false });
  });

  it("opens the leave sheet from the header and lands on the Leave tab when it is done", async () => {
    nav.params = new URLSearchParams("view=list&month=2026-10");
    const user = userEvent.setup();
    render(<AttendanceView />);
    expect(screen.queryByTestId("leave-form")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Ask for leave/ }));
    await user.click(screen.getByRole("button", { name: "done" }));
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=leave", { scroll: false });
    await user.click(screen.getByRole("button", { name: "dismiss" }));
    expect(screen.queryByTestId("leave-form")).toBeNull();
  });

  it("renders the page inside a Suspense boundary", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { name: "Attendance" })).toBeTruthy();
  });
});
