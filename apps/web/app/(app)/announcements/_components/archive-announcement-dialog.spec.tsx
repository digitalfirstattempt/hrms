// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ArchiveAnnouncementDialog } from "./archive-announcement-dialog";
import type { Announcement } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useArchiveAnnouncement: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let archive: Mutation;
const onOpenChange = vi.fn();
const post = { id: "a1", title: "Office closed" } as unknown as Announcement;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  archive = { mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false, error: null };
  q.useArchiveAnnouncement.mockReturnValue(archive);
});
afterEach(cleanup);

describe("ArchiveAnnouncementDialog", () => {
  it("stays closed with no announcement", () => {
    render(<ArchiveAnnouncementDialog announcement={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the announcement and archives it on confirm", async () => {
    const user = userEvent.setup();
    render(<ArchiveAnnouncementDialog announcement={post} onOpenChange={onOpenChange} />);
    expect(screen.getByText(/"Office closed" will no longer show for anyone/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove announcement" }));
    expect(archive.mutate.mock.calls[0][0]).toBe("a1");
    archive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Announcement removed.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(archive.reset).toHaveBeenCalled();
  });

  it("cancels without calling the API", async () => {
    const user = userEvent.setup();
    render(<ArchiveAnnouncementDialog announcement={post} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(archive.mutate).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    render(<ArchiveAnnouncementDialog announcement={post} onOpenChange={onOpenChange} />);
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API refusal", () => {
    archive.isError = true;
    archive.error = new ApiError(403, ["Only the author can remove this."]);
    render(<ArchiveAnnouncementDialog announcement={post} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Only the author can remove this.")).toBeTruthy();
  });

  it("disables the button while removing", () => {
    archive.isPending = true;
    render(<ArchiveAnnouncementDialog announcement={post} onOpenChange={onOpenChange} />);
    expect((screen.getByRole("button", { name: "Removing…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
