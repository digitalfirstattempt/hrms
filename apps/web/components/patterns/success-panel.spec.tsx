// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SuccessPanel, copyReference } from "./success-panel";

const toast = vi.hoisted(() => ({ success: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
// `StatusBadge`'s file also holds the stage badges, which read the API client; the panel uses neither.
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

beforeEach(() => {
  toast.success.mockReset();
  toast.message.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show() {
  render(
    <SuccessPanel
      title="Registration submitted successfully!"
      line="We will review your details."
      reference="REG-0042"
      date="27 Nov 2026, 7:30 pm"
      status={{ label: "Under review", tone: "warning" }}
      steps={[
        { title: "Document check", status: { label: "In progress", tone: "info" }, time: "1–3 working days" },
        { title: "Approval", status: { label: "Pending", tone: "neutral" } },
      ]}
      help={["Check your email", "Track your status", "Need help? Call us"]}
      action={{ label: "Go to home", href: "/" }}
    />,
  );
}

describe("copyReference", () => {
  it("writes the reference and says it was copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    await expect(copyReference("REG-0042", { writeText })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("REG-0042");
    expect(toast.success).toHaveBeenCalledWith("Reference ID copied.");
  });

  it("asks to copy by hand when the clipboard refuses", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    await expect(copyReference("REG-0042", { writeText })).resolves.toBe(false);
    expect(toast.message).toHaveBeenCalledWith("Copy the reference ID by hand: REG-0042");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("asks to copy by hand when there is no clipboard", async () => {
    await expect(copyReference("REG-0042", undefined)).resolves.toBe(false);
    expect(toast.message).toHaveBeenCalledOnce();
  });
});

describe("SuccessPanel", () => {
  it("shows the title, line, reference, date and status", () => {
    show();
    expect(screen.getByRole("heading", { level: 1, name: "Registration submitted successfully!" })).toBeTruthy();
    expect(screen.getByText("We will review your details.")).toBeTruthy();
    expect(screen.getByText("REG-0042")).toBeTruthy();
    expect(screen.getByText("27 Nov 2026, 7:30 pm")).toBeTruthy();
    expect(screen.getByText("Under review")).toBeTruthy();
  });

  it("copies the reference ID with the copy button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    show();
    // userEvent installs its own clipboard on setup; replace it after.
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByRole("button", { name: "Copy reference ID" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("REG-0042"));
    expect(toast.success).toHaveBeenCalledWith("Reference ID copied.");
  });

  it("lists what happens next as numbered steps with status pills and time hints", () => {
    show();
    expect(screen.getByRole("heading", { name: "What happens next?" })).toBeTruthy();
    const items = within(screen.getAllByRole("list")[0] as HTMLElement).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain("1");
    expect(items[0]?.textContent).toContain("Document check");
    expect(items[0]?.textContent).toContain("In progress");
    expect(items[0]?.textContent).toContain("1–3 working days");
    expect(items[1]?.textContent).toContain("Approval");
    expect(items[1]?.textContent).toContain("Pending");
  });

  it("shows the help strip and the primary action link", () => {
    show();
    expect(screen.getByText("Track your status")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to home" }).getAttribute("href")).toBe("/");
  });

  it("leaves out the next steps and help when none are given", () => {
    render(<SuccessPanel title="Done" line="Saved." reference="X-1" date="today" status={{ label: "Open", tone: "info" }} steps={[]} action={{ label: "Home", href: "/" }} />);
    expect(screen.queryByText("What happens next?")).toBeNull();
    expect(screen.queryAllByRole("list")).toHaveLength(0);
  });
});
