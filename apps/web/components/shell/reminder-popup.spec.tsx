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

function setup() {
  const onOpen = vi.fn();
  const onRead = vi.fn();
  render(<ReminderPopup items={items} onOpen={onOpen} onRead={onRead} busy={false} />);
  return { onOpen, onRead, user: userEvent.setup() };
}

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

  it("puts one off for later with the button or Esc, and writes nothing", async () => {
    const { onRead, onOpen, user } = setup();
    await user.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.getByRole("dialog", { name: "Incentive due" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRead).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    expect(Object.keys(JSON.parse(sessionStorage.getItem("fa:reminder-snooze") ?? "{}"))).toEqual(["n1", "n2"]);
  });
});
