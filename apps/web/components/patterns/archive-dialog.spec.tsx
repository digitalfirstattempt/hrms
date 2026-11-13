// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArchiveDialog } from "./archive-dialog";

afterEach(cleanup);

function setup(props: Partial<React.ComponentProps<typeof ArchiveDialog>> = {}) {
  const onOpenChange = vi.fn();
  const onConfirm = vi.fn();
  render(
    <ArchiveDialog open onOpenChange={onOpenChange} title="Archive Deepa Textiles?" description="It leaves the lists." confirmLabel="Archive client" pending={false} onConfirm={onConfirm} {...props} />,
  );
  return { onOpenChange, onConfirm, user: userEvent.setup() };
}

describe("ArchiveDialog", () => {
  it("renders nothing while closed", () => {
    render(<ArchiveDialog open={false} onOpenChange={vi.fn()} title="T" description="D" confirmLabel="Go" pending={false} onConfirm={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("states what is archived and confirms", async () => {
    const { onConfirm, user } = setup();
    expect(screen.getByText("Archive Deepa Textiles?")).toBeTruthy();
    expect(screen.getByText("It leaves the lists.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Archive client" }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it("closes on Cancel without confirming", async () => {
    const { onOpenChange, onConfirm, user } = setup();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("shows the default pending text and disables the button while it runs", () => {
    setup({ pending: true });
    expect((screen.getByRole("button", { name: "Archiving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows a custom pending text", () => {
    setup({ pending: true, pendingLabel: "Removing…" });
    expect(screen.getByRole("button", { name: "Removing…" })).toBeTruthy();
  });
});
