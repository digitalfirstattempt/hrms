// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { AnnouncementPoll } from "./announcement-poll";
import type { Announcement } from "./queries";

const q = vi.hoisted(() => ({ useVoteAnnouncement: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

type Poll = NonNullable<Announcement["poll"]>;
const announcement = { id: "a1", title: "Lunch on Friday or Saturday?" } as unknown as Announcement;
const poll = (over: Record<string, unknown> = {}): Poll =>
  ({
    totalVotes: null,
    myVoteOptionId: null,
    options: [
      { id: "o1", label: "Friday", votes: null },
      { id: "o2", label: "Saturday", votes: null },
    ],
    ...over,
  }) as unknown as Poll;

let vote: { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
beforeEach(() => {
  vi.clearAllMocks();
  vote = { mutate: vi.fn(), isPending: false };
  q.useVoteAnnouncement.mockReturnValue(vote);
});
afterEach(cleanup);

describe("AnnouncementPoll voting", () => {
  it("sends the chosen option and confirms", async () => {
    const user = userEvent.setup();
    render(<AnnouncementPoll announcement={announcement} poll={poll()} />);
    await user.click(screen.getByRole("radio", { name: "Saturday" }));
    await user.click(screen.getByRole("button", { name: "Vote" }));
    expect(vote.mutate.mock.calls[0][0]).toEqual({ id: "a1", optionId: "o2" });
    vote.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Vote recorded.");
  });

  it("shows the API's sentence when a second vote is refused", async () => {
    const user = userEvent.setup();
    render(<AnnouncementPoll announcement={announcement} poll={poll()} />);
    await user.click(screen.getByRole("radio", { name: "Friday" }));
    await user.click(screen.getByRole("button", { name: "Vote" }));
    vote.mutate.mock.calls[0][1].onError(new ApiError(409, ["You already voted."]));
    expect(toast.error).toHaveBeenCalledWith("You already voted.");
  });

  it("asks to choose when the form is submitted with nothing selected", () => {
    render(<AnnouncementPoll announcement={announcement} poll={poll()} />);
    const form = screen.getByRole("button", { name: "Vote" }).closest("form") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(toast.error).toHaveBeenCalledWith("Choose an option first.");
    expect(vote.mutate).not.toHaveBeenCalled();
  });

  it("disables the button while the vote is sent", () => {
    vote.isPending = true;
    render(<AnnouncementPoll announcement={announcement} poll={poll()} />);
    expect((screen.getByRole("button", { name: "Voting…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("AnnouncementPoll after voting", () => {
  it("shows only the voter's own choice, with no counts", () => {
    render(<AnnouncementPoll announcement={announcement} poll={poll({ myVoteOptionId: "o1" })} />);
    expect(screen.getByText("You voted. Only the author and the Owner see the results.")).toBeTruthy();
    expect(screen.getByText("Friday")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Vote" })).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
  });
});

describe("AnnouncementPoll results", () => {
  it("shows counts, shares and the author's mark for the author", () => {
    const p = poll({
      totalVotes: 4,
      myVoteOptionId: "o1",
      options: [
        { id: "o1", label: "Friday", votes: 3 },
        { id: "o2", label: "Saturday", votes: 1 },
      ],
    });
    render(<AnnouncementPoll announcement={announcement} poll={p} />);
    expect(screen.getByText("3 · 75%")).toBeTruthy();
    expect(screen.getByText("1 · 25%")).toBeTruthy();
    expect(screen.getByLabelText("Your vote")).toBeTruthy();
    expect(screen.getByLabelText("Friday: 3 of 4 votes")).toBeTruthy();
    expect(screen.getByText(/4 votes/)).toBeTruthy();
  });

  it("reads 0% with no votes yet and a singular vote with one", () => {
    const none = poll({ totalVotes: 0, options: [{ id: "o1", label: "Friday", votes: null }] });
    const { unmount } = render(<AnnouncementPoll announcement={announcement} poll={none} />);
    expect(screen.getByText("0 · 0%")).toBeTruthy();
    expect(screen.getByText(/0 votes/)).toBeTruthy();
    unmount();
    const one = poll({ totalVotes: 1, options: [{ id: "o1", label: "Friday", votes: 1 }] });
    render(<AnnouncementPoll announcement={announcement} poll={one} />);
    expect(screen.getByText(/1 vote ·/)).toBeTruthy();
  });
});
