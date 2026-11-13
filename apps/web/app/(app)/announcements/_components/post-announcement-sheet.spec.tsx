// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PostAnnouncementSheet } from "./post-announcement-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: Error | null; reset: ReturnType<typeof vi.fn> };
const q = vi.hoisted(() => ({ usePostAnnouncement: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let post: Mutation;
const onOpenChange = vi.fn();
const show = (open = true) => render(<PostAnnouncementSheet open={open} onOpenChange={onOpenChange} audience="Your recruiters see it." />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  post = { mutate: vi.fn(), isPending: false, isError: false, error: null, reset: vi.fn() };
  q.usePostAnnouncement.mockReturnValue(post);
});
afterEach(cleanup);

describe("PostAnnouncementSheet", () => {
  it("renders nothing while closed", () => {
    show(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("describes who the post reaches and posts title and message", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByText("Your recruiters see it.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Title/), "Office closed");
    await user.type(screen.getByLabelText(/^Message/), "Back on Monday");
    await user.click(screen.getByRole("button", { name: "Post announcement" }));
    expect(post.mutate.mock.calls[0][0]).toEqual({ title: "Office closed", body: "Back on Monday" });
    post.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Announcement posted.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not post with an empty title", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Post announcement" }));
    expect(post.mutate).not.toHaveBeenCalled();
  });

  it("closes on Cancel", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API refusal", () => {
    post.isError = true;
    post.error = new ApiError(403, ["You can't post announcements."]);
    show();
    expect(screen.getByText("You can't post announcements.")).toBeTruthy();
  });

  it("disables posting while the request is in flight", () => {
    post.isPending = true;
    show();
    expect((screen.getByRole("button", { name: "Posting…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("PostAnnouncementSheet poll", () => {
  it("turns into a poll with two options, adds and removes options, then posts the options", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Add a poll" }));
    expect(screen.getByLabelText(/^Question/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove option/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add option" }));
    expect(screen.getAllByRole("textbox", { name: /^Option/ })).toHaveLength(3);
    await user.type(screen.getByLabelText(/^Question/), "Lunch?");
    await user.type(screen.getByLabelText(/^Message/), "Pick one");
    await user.type(screen.getByRole("textbox", { name: "Option 1" }), "Friday");
    await user.type(screen.getByRole("textbox", { name: "Option 2" }), "Saturday");
    await user.click(screen.getByRole("button", { name: "Remove option 3" }));
    expect(screen.getAllByRole("textbox", { name: /^Option/ })).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Post poll" }));
    expect(post.mutate.mock.calls[0][0]).toEqual({ title: "Lunch?", body: "Pick one", pollOptions: ["Friday", "Saturday"] });
    post.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Poll posted.");
  });

  it("stops offering more options at the maximum", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Add a poll" }));
    for (let i = 0; i < 8; i += 1) await user.click(screen.getByRole("button", { name: "Add option" }));
    expect(screen.getAllByRole("textbox", { name: /^Option/ })).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Add option" })).toBeNull();
  });

  it("goes back to a plain announcement with Remove poll", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Add a poll" }));
    await user.click(screen.getByRole("button", { name: "Remove poll" }));
    expect(screen.getByRole("button", { name: "Add a poll" })).toBeTruthy();
    expect(screen.getByLabelText(/^Title/)).toBeTruthy();
  });
});
