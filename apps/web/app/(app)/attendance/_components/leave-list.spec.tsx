// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LeaveList } from "./leave-list";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/attendance",
  useSearchParams: () => nav.params,
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "MANAGER" }) }));
vi.mock("./leave-detail-sheet", () => ({
  LeaveDetailSheet: ({ leave, onOpenChange }: { leave: { code: number } | null; onOpenChange: (o: boolean) => void }) => (
    <div data-testid="detail">
      {leave ? `open LV-${leave.code}` : "closed"}
      <button onClick={() => onOpenChange(false)}>close detail</button>
    </div>
  ),
}));
const q = vi.hoisted(() => ({ useLeaves: vi.fn() }));
vi.mock("./queries", () => q);

const leave = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  code: 7,
  startDate: "2026-11-16",
  endDate: "2026-11-18",
  startHalf: false,
  endHalf: false,
  days: 3,
  reason: "Family function",
  status: "PENDING",
  canDecide: false,
  leaveType: { name: "Casual leave", paid: true },
  person: { id: "p1", name: "Deepa", role: "RECRUITER" },
  ...over,
});
const data = (items: unknown[]) =>
  q.useLeaves.mockReturnValue({ data: { items, page: 1, pageSize: 20, total: items.length }, isPending: false, error: null, isFetching: false });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  nav.params = new URLSearchParams("tab=leave");
});
afterEach(cleanup);

describe("LeaveList", () => {
  it("asks for the caller's own leave and prints dates, code, type, days, reason and status", () => {
    data([leave()]);
    render(<LeaveList lead={false} />);
    expect(q.useLeaves).toHaveBeenCalledWith({ userId: "u1", page: 1, pageSize: 20 });
    expect(screen.getByText("Mon, 16 Nov, 2026 – Wed, 18 Nov, 2026")).toBeTruthy();
    expect(screen.getByText("LV-0007")).toBeTruthy();
    expect(screen.getByText("Casual leave")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText("Family function")).toBeTruthy();
    expect(screen.getByText("Pending")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "To approve" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Person" })).toBeNull();
  });

  it("shows a single date, unpaid and half-day notes", () => {
    data([
      leave({ startDate: "2026-11-16", endDate: "2026-11-16", days: 0.5, startHalf: true, leaveType: { name: "Loss of pay", paid: false } }),
      leave({ id: "l2", code: 8, endHalf: true }),
    ]);
    render(<LeaveList lead={false} />);
    expect(screen.getByText("Unpaid")).toBeTruthy();
    expect(screen.getAllByText("Half day").length).toBe(2);
    expect(screen.getByText("Mon, 16 Nov, 2026")).toBeTruthy();
  });

  it("opens the detail sheet from a row, with View for what cannot be decided", async () => {
    data([leave()]);
    const user = userEvent.setup();
    render(<LeaveList lead={false} />);
    await user.click(screen.getByRole("button", { name: "Open leave LV-0007" }));
    expect(screen.getByTestId("detail").textContent).toContain("open LV-7");
    expect(screen.getByRole("button", { name: "Open leave LV-0007" }).textContent).toBe("View");
    await user.click(screen.getByRole("button", { name: "close detail" }));
    expect(screen.getByTestId("detail").textContent).toContain("closed");
  });

  it("explains an empty own list", () => {
    data([]);
    render(<LeaveList lead={false} />);
    expect(screen.getByText("No leave yet")).toBeTruthy();
    expect(screen.getByText(/Use “Ask for leave”/)).toBeTruthy();
  });

  it("loads with skeletons and reports a failure", () => {
    q.useLeaves.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const { container, unmount } = render(<LeaveList lead={false} />);
    expect(container.querySelectorAll("[data-slot=skeleton]").length).toBe(3);
    unmount();
    q.useLeaves.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Leave failed."]), isFetching: false });
    render(<LeaveList lead={false} />);
    expect(screen.getByText("Leave failed.")).toBeTruthy();
  });

  it("a plain person cannot reach the approval view through the URL", () => {
    nav.params = new URLSearchParams("tab=leave&view=decide");
    data([]);
    render(<LeaveList lead={false} />);
    expect(q.useLeaves).toHaveBeenCalledWith({ userId: "u1", page: 1, pageSize: 20 });
  });

  describe("for a lead", () => {
    it("switches to To approve through the URL and back", async () => {
      data([leave()]);
      const user = userEvent.setup();
      const { unmount } = render(<LeaveList lead />);
      await user.click(screen.getByRole("tab", { name: "To approve" }));
      expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=leave&view=decide", { scroll: false });
      unmount();
      nav.params = new URLSearchParams("tab=leave&view=decide");
      render(<LeaveList lead />);
      await user.click(screen.getByRole("tab", { name: "My leave" }));
      expect(nav.replace).toHaveBeenLastCalledWith("/attendance?tab=leave", { scroll: false });
    });

    it("lists what is waiting with the person and a Review button where the API allows a decision", () => {
      nav.params = new URLSearchParams("tab=leave&view=decide");
      data([leave({ canDecide: true })]);
      render(<LeaveList lead />);
      expect(q.useLeaves).toHaveBeenCalledWith({ toDecide: true, page: 1, pageSize: 20 });
      expect(screen.getByText("Deepa")).toBeTruthy();
      expect(screen.getByText("Recruiter")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Open leave LV-0007" }).textContent).toBe("Review");
    });

    it("says there is nothing to approve", () => {
      nav.params = new URLSearchParams("tab=leave&view=decide");
      data([]);
      render(<LeaveList lead />);
      expect(screen.getByText("Nothing to approve")).toBeTruthy();
    });
  });

  it("pages and clamps a page past the end", async () => {
    q.useLeaves.mockReturnValue({ data: { items: [leave()], page: 1, pageSize: 20, total: 45 }, isPending: false, error: null, isFetching: false });
    const user = userEvent.setup();
    const { unmount } = render(<LeaveList lead={false} />);
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=leave&page=2", { scroll: false });
    unmount();
    q.useLeaves.mockReturnValue({ data: { items: [], page: 8, pageSize: 20, total: 45 }, isPending: false, error: null, isFetching: false });
    render(<LeaveList lead={false} />);
    expect(nav.replace).toHaveBeenCalledWith("/attendance?tab=leave&page=3", { scroll: false });
  });
});
