// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ReminderPopup, type ReminderItem } from "./reminder-popup";

const items: ReminderItem[] = [
  { id: "n2", label: "Incentive due", message: "Deepa's incentive is due.", createdAt: "2026-11-25T10:00:00Z" },
  { id: "n1", label: "Vendor payout due", message: "Pay Deepa Staffing on 30 Nov.", createdAt: "2026-11-25T09:00:00Z" },
];

function setup(list: readonly ReminderItem[] = items, extra?: React.ReactNode) {
  const onOpen = vi.fn();
  const onRead = vi.fn();
  render(
    <>
      <ReminderPopup items={list} onOpen={onOpen} onRead={onRead} busy={false} />
      {extra}
    </>,
  );
  return { onOpen, onRead, user: userEvent.setup() };
}

const snoozedIds = () => Object.keys(JSON.parse(sessionStorage.getItem("fa:reminder-snooze") ?? "{}")).sort();

beforeEach(() => {
  installDomPolyfills();
  sessionStorage.clear();
});
afterEach(cleanup);

describe("ReminderPopup", () => {
  it("shows the oldest reminder and how many more wait", () => {
    setup();
    expect(screen.getByRole("dialog", { name: "Vendor payout due" })).toBeTruthy();
    expect(screen.getByText("Pay Deepa Staffing on 30 Nov.")).toBeTruthy();
    expect(screen.getByText(/1 more reminder waiting/)).toBeTruthy();
  });

  it("does not block the page: no modal flag, and the page's own buttons still work (T-2411)", async () => {
    const onPage = vi.fn();
    const { user } = setup(
      items,
      <button type="button" onClick={onPage}>
        Theme
      </button>,
    );
    expect(screen.getByRole("dialog").getAttribute("aria-modal")).toBe("false");
    await user.click(screen.getByRole("button", { name: "Theme" }));
    expect(onPage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Vendor payout due" })).toBeTruthy();
  });

  it("opens and marks read, then shows the next one", async () => {
    const { onOpen, user } = setup();
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "n1" }));
    expect(screen.getByRole("dialog", { name: "Incentive due" })).toBeTruthy();
  });

  it("marks one read without opening it", async () => {
    const { onRead, onOpen, user } = setup();
    await user.click(screen.getByRole("button", { name: "Mark as read" }));
    expect(onRead).toHaveBeenCalledWith(expect.objectContaining({ id: "n1" }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("Later puts every reminder shown off at once, not just the top one (T-2411)", async () => {
    const { onRead, onOpen, user } = setup();
    await user.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRead).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    expect(snoozedIds()).toEqual(["n1", "n2"]);
  });

  it("Esc puts them all off (T-2411)", async () => {
    const { user } = setup();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(snoozedIds()).toEqual(["n1", "n2"]);
  });

  it("the close button puts them all off", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Close reminders for an hour" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(snoozedIds()).toEqual(["n1", "n2"]);
  });

  it("Esc inside another dialog of the page leaves the reminders alone", async () => {
    const { user } = setup(
      items,
      <div role="dialog" aria-label="Edit client">
        <input aria-label="Name" />
      </div>,
    );
    await user.click(screen.getByRole("textbox", { name: "Name" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Vendor payout due" })).toBeTruthy();
    expect(snoozedIds()).toEqual([]);
  });

  it("a pile of 25 reminders is one card, cleared with Mark all as read (T-2411)", async () => {
    const pile = Array.from({ length: 25 }, (_, i) => ({
      id: `j${String(i).padStart(2, "0")}`,
      label: "Joining handed to you",
      message: `Confirm whether Deepa ${i} joined.`,
      createdAt: `2026-11-25T09:${String(i).padStart(2, "0")}:00Z`,
    }));
    const { onRead, user } = setup(pile);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByText(/24 more reminders waiting/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Mark all as read" }));
    expect(onRead).toHaveBeenCalledTimes(25);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a single reminder has no Mark all button", () => {
    setup([items[0]!]);
    expect(screen.queryByRole("button", { name: "Mark all as read" })).toBeNull();
    expect(screen.queryByText(/more reminder/)).toBeNull();
  });

  it("shows nothing when there are no reminders, and Esc then does nothing", async () => {
    const { user } = setup([]);
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.keyboard("{Escape}");
    expect(snoozedIds()).toEqual([]);
  });

  it("keeps reminders put off earlier in this tab hidden", () => {
    sessionStorage.setItem("fa:reminder-snooze", JSON.stringify({ n1: Date.now() + 60_000 }));
    setup();
    expect(screen.getByRole("dialog", { name: "Incentive due" })).toBeTruthy();
    expect(screen.queryByText(/more reminder/)).toBeNull();
  });
});
