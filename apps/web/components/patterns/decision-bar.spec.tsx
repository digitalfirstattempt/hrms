// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DecisionBar } from "./decision-bar";

afterEach(cleanup);

function names() {
  return screen.queryAllByRole("button").map((button) => button.textContent);
}

describe("DecisionBar", () => {
  it("renders nothing without a handler", () => {
    const { container } = render(<DecisionBar />);
    expect(container.innerHTML).toBe("");
  });

  it("shows the three decisions in order when all are allowed", () => {
    render(<DecisionBar onRequestChanges={() => undefined} onReject={() => undefined} onApprove={() => undefined} />);
    expect(screen.getByRole("group", { name: "Decision" })).toBeTruthy();
    expect(names()).toEqual(["Request changes", "Reject", "Approve"]);
  });

  it("shows only the decisions whose handler is passed", () => {
    render(<DecisionBar onApprove={() => undefined} />);
    expect(names()).toEqual(["Approve"]);
    cleanup();
    render(<DecisionBar onReject={() => undefined} onRequestChanges={() => undefined} />);
    expect(names()).toEqual(["Request changes", "Reject"]);
  });

  it("runs the clicked decision only", async () => {
    const onRequestChanges = vi.fn();
    const onReject = vi.fn();
    const onApprove = vi.fn();
    const user = userEvent.setup();
    render(<DecisionBar onRequestChanges={onRequestChanges} onReject={onReject} onApprove={onApprove} />);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onReject).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(onReject).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Request changes" }));
    expect(onRequestChanges).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["approve", ["Request changes", "Reject", "Approving…"]],
    ["reject", ["Request changes", "Rejecting…", "Approve"]],
    ["changes", ["Sending…", "Reject", "Approve"]],
  ] as const)("while %s is pending names it and disables every button", async (pending, expected) => {
    const onApprove = vi.fn();
    const user = userEvent.setup();
    render(<DecisionBar onRequestChanges={() => undefined} onReject={() => undefined} onApprove={onApprove} pending={pending} />);
    expect(names()).toEqual(expected);
    const buttons = screen.getAllByRole("button") as HTMLButtonElement[];
    for (const button of buttons) expect(button.disabled).toBe(true);
    await user.click(buttons[2] as HTMLButtonElement);
    expect(onApprove).not.toHaveBeenCalled();
  });

  it("enables the buttons when pending is null", () => {
    render(<DecisionBar onApprove={() => undefined} pending={null} />);
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("sticks to the bottom on a phone only and colours Approve green", () => {
    render(<DecisionBar onApprove={() => undefined} />);
    const bar = screen.getByRole("group", { name: "Decision" });
    expect(bar.className).toContain("sticky bottom-0");
    expect(bar.className).toContain("sm:static");
    expect(screen.getByRole("button", { name: "Approve" }).className).toContain("bg-success");
  });
});
