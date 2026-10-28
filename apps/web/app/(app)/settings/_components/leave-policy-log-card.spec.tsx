// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LeavePolicyLogCard } from "./leave-policy-log-card";

const hook = vi.hoisted(() => ({ useLeavePolicyChanges: vi.fn() }));
vi.mock("./leave-policy-queries", () => hook);

const change = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  subject: "LEAVE_TYPE",
  action: "UPDATED",
  label: "Casual leave",
  details: ["Yearly allowance changed from 10 days to 12 days", "First year is now pro-rated"],
  changedBy: { id: "u1", name: "Deepa", role: "BOSS" },
  createdAt: "2026-10-28T04:22:00.000Z",
  ...over,
});
const result = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, error: null, isPending: false, refetch: vi.fn(), ...extra });

beforeEach(() => {
  installDomPolyfills();
  hook.useLeavePolicyChanges.mockReset();
});
afterEach(cleanup);

describe("LeavePolicyLogCard", () => {
  it("shows each change with its action, label, what moved and who and when", () => {
    hook.useLeavePolicyChanges.mockReturnValue(result({ items: [change(), change({ id: "c2", subject: "HOLIDAY", action: "CREATED", label: "25 Dec 2026: Deepa day", details: [] })], total: 2, page: 1, pageSize: 20 }));
    render(<LeavePolicyLogCard />);
    expect(screen.getByText("Changed")).toBeTruthy();
    expect(screen.getByText("Casual leave")).toBeTruthy();
    expect(screen.getByText("Yearly allowance changed from 10 days to 12 days")).toBeTruthy();
    expect(screen.getByText("First year is now pro-rated")).toBeTruthy();
    expect(screen.getByText("Added")).toBeTruthy();
    expect(screen.getByText("25 Dec 2026: Deepa day")).toBeTruthy();
    expect(screen.getAllByText(/Deepa · /).length).toBe(2);
    // one page only: no pager
    expect(screen.queryByText(/Showing/)).toBeNull();
  });

  it("shows an empty note when nothing has changed yet", () => {
    hook.useLeavePolicyChanges.mockReturnValue(result({ items: [], total: 0, page: 1, pageSize: 20 }));
    render(<LeavePolicyLogCard />);
    expect(screen.getByText(/No changes yet/)).toBeTruthy();
  });

  it("shows the load error with a retry that asks again", async () => {
    const refetch = vi.fn();
    hook.useLeavePolicyChanges.mockReturnValue({ data: undefined, error: new ApiError(500, ["The log could not be read."]), isPending: false, refetch });
    render(<LeavePolicyLogCard />);
    expect(screen.getByText("The log could not be read.")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("shows No access for a role that may not read it", () => {
    hook.useLeavePolicyChanges.mockReturnValue({ data: undefined, error: new ApiError(403, ["You do not have permission to do this."]), isPending: false, refetch: vi.fn() });
    render(<LeavePolicyLogCard />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("shows a placeholder while it loads", () => {
    hook.useLeavePolicyChanges.mockReturnValue({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    const { container } = render(<LeavePolicyLogCard />);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy();
    expect(screen.queryByText(/No changes yet/)).toBeNull();
  });

  it("asks for the first page of everything, then for one subject from page 1 again", async () => {
    // the API echoes the page it was asked for
    hook.useLeavePolicyChanges.mockImplementation((_subject: unknown, page: number, pageSize: number) => result({ items: [change()], total: 45, page, pageSize }));
    const user = userEvent.setup();
    render(<LeavePolicyLogCard />);
    expect(hook.useLeavePolicyChanges).toHaveBeenLastCalledWith(undefined, 1, 20);

    // go to page 3, then change the filter: the page goes back to 1
    await user.click(screen.getByRole("button", { name: /Next/ }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hook.useLeavePolicyChanges).toHaveBeenLastCalledWith(undefined, 3, 20);

    await user.click(screen.getByRole("combobox", { name: "Show changes to" }));
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Holidays" }));
    expect(hook.useLeavePolicyChanges).toHaveBeenLastCalledWith("HOLIDAY", 1, 20);

    await user.click(screen.getByRole("combobox", { name: "Show changes to" }));
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Everything" }));
    expect(hook.useLeavePolicyChanges).toHaveBeenLastCalledWith(undefined, 1, 20);
  });

  it("offers every subject in the filter", async () => {
    hook.useLeavePolicyChanges.mockReturnValue(result({ items: [], total: 0, page: 1, pageSize: 20 }));
    const user = userEvent.setup();
    render(<LeavePolicyLogCard />);
    await user.click(screen.getByRole("combobox", { name: "Show changes to" }));
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Everything", "Leave types", "Holidays", "Weekly offs"]);
  });
});
