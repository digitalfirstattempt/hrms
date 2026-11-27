// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ArchiveDialog } from "./archive-dialog";
import { ConfirmDialog } from "./confirm-dialog";

beforeEach(installDomPolyfills);
afterEach(cleanup);

function setup(props: Partial<React.ComponentProps<typeof ConfirmDialog>> = {}) {
  const onConfirm = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      description="The request goes to the Owner for approval."
      confirmLabel="Submit"
      pending={false}
      onConfirm={onConfirm}
      {...props}
    />,
  );
  return { onConfirm, onOpenChange, user: userEvent.setup() };
}

describe("ConfirmDialog (PT-10)", () => {
  it("shows 'Please confirm', the consequence, Cancel and the primary button by default", async () => {
    const { onConfirm, user } = setup();
    expect(screen.getByRole("heading", { name: "Please confirm" })).toBeTruthy();
    expect(screen.getByText("The request goes to the Owner for approval.")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Submit" });
    expect(confirm.className).toContain("bg-primary");
    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("uses the destructive button and a custom title and cancel label", () => {
    setup({ tone: "destructive", title: "Remove task?", cancelLabel: "Keep it" });
    expect(screen.getByRole("heading", { name: "Remove task?" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Submit" }).className).toContain("text-destructive");
    expect(screen.getByRole("button", { name: "Keep it" })).toBeTruthy();
  });

  it("closes on Cancel without confirming", async () => {
    const { onConfirm, onOpenChange, user } = setup();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("disables the button and shows the pending text while the request runs", () => {
    setup({ pending: true });
    const button = screen.getByRole("button", { name: "Working…" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
  });

  it("renders nothing while closed", () => {
    setup({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("ArchiveDialog on ConfirmDialog", () => {
  it("is destructive with 'Archiving…' while pending, or the given pending label", () => {
    const props = { open: true, onOpenChange: vi.fn(), title: "Archive client?", description: "It leaves the list.", confirmLabel: "Archive", onConfirm: vi.fn() };
    const { rerender } = render(<ArchiveDialog {...props} pending={false} />);
    expect(screen.getByRole("button", { name: "Archive" }).className).toContain("text-destructive");
    rerender(<ArchiveDialog {...props} pending />);
    expect((screen.getByRole("button", { name: "Archiving…" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<ArchiveDialog {...props} pending pendingLabel="Withdrawing…" />);
    expect(screen.getByRole("button", { name: "Withdrawing…" })).toBeTruthy();
  });
});
