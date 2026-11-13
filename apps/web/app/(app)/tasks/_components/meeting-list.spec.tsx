// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MeetingList } from "./meeting-list";

const q = vi.hoisted(() => ({ useMeetings: vi.fn(), useCancelMeeting: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));

const meeting = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  title: "Weekly review",
  startsAt: "2026-11-20T04:30:00.000Z",
  endsAt: "2026-11-20T05:30:00.000Z",
  location: "Room 2",
  notes: "Agenda text",
  organizer: { id: "me", name: "Deepa Me" },
  attendees: [
    { id: "me", name: "Deepa Me" },
    { id: "u2", name: "Deepa Two" },
  ],
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 20, ...extra },
  isPending: false,
  error: null,
  isFetching: false,
});

let cancel: { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const onParams = vi.fn();
const onEdit = vi.fn();

function show(opts: { role?: Role; result?: unknown; when?: "UPCOMING" | "PAST" } = {}) {
  q.useMeetings.mockReturnValue(opts.result ?? page([meeting()]));
  return render(<MeetingList me={{ id: "me", role: opts.role ?? "MANAGER" }} when={opts.when ?? "UPCOMING"} page={1} pageSize={20} onParams={onParams} onEdit={onEdit} />);
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  cancel = { mutate: vi.fn(), isPending: false };
  q.useCancelMeeting.mockReturnValue(cancel);
});
afterEach(cleanup);

describe("MeetingList reading", () => {
  it("asks for the right window and page", () => {
    show({ when: "PAST" });
    expect(q.useMeetings).toHaveBeenCalledWith({ when: "PAST", page: 1, pageSize: 20 });
  });

  it("groups meetings by India day and prints times, place, people and agenda", () => {
    show({
      result: page([
        meeting(),
        meeting({ id: "m2", title: "Second", location: null, notes: null, organizer: { id: "u3", name: "Deepa Three" }, attendees: [{ id: "me", name: "Deepa Me" }] }),
        // 19:00 UTC on the 20th is 00:30 on the 21st in India: a new group
        meeting({ id: "m3", title: "Late night", startsAt: "2026-11-20T19:00:00.000Z", endsAt: "2026-11-20T19:30:00.000Z" }),
      ]),
    });
    const sections = screen.getAllByRole("region");
    expect(sections).toHaveLength(2);
    expect(within(sections[0]!).getByText("Weekly review")).toBeTruthy();
    expect(within(sections[0]!).getByText("Second")).toBeTruthy();
    expect(within(sections[0]!).getByText("Room 2")).toBeTruthy();
    expect(within(sections[0]!).getByText("Agenda text")).toBeTruthy();
    expect(within(sections[0]!).getByText(/You with you, Deepa Two/)).toBeTruthy();
    expect(within(sections[0]!).getByText(/Deepa Three with you/)).toBeTruthy();
    expect(within(sections[1]!).getByText("Late night")).toBeTruthy();
    expect(within(sections[1]!).getByRole("heading").textContent).toContain("21");
  });

  it("shows skeletons while loading and the API error on failure", () => {
    const loading = show({ result: { data: undefined, isPending: true, error: null, isFetching: true } });
    expect(screen.queryByRole("region")).toBeNull();
    loading.unmount();
    show({ result: { data: undefined, isPending: false, error: new ApiError(500, ["Meetings failed."]), isFetching: false } });
    expect(screen.getByText(/Meetings failed\./)).toBeTruthy();
  });

  it("has an empty state for upcoming and for past", () => {
    const upcoming = show({ result: page([]) });
    expect(screen.getByText("No upcoming meetings")).toBeTruthy();
    upcoming.unmount();
    show({ result: page([]), when: "PAST" });
    expect(screen.getByText("No past meetings")).toBeTruthy();
  });

  it("switches window through the select and clears the page; Upcoming drops the param", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("combobox", { name: "Which meetings" }));
    await user.click(screen.getByRole("option", { name: "Past" }));
    expect(onParams).toHaveBeenCalledWith({ when: "PAST", mpage: null });
    cleanup();
    show({ when: "PAST" });
    await user.click(screen.getByRole("combobox", { name: "Which meetings" }));
    await user.click(screen.getByRole("option", { name: "Upcoming" }));
    expect(onParams).toHaveBeenCalledWith({ when: null, mpage: null });
  });

  it("pages with the mpage param", async () => {
    const user = userEvent.setup();
    show({ result: page([meeting()], { total: 45, page: 2 }) });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(onParams).toHaveBeenCalledWith({ mpage: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(onParams).toHaveBeenCalledWith({ mpage: null });
  });
});

describe("MeetingList actions", () => {
  it("lets the organizer edit and cancel an upcoming meeting", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Actions for Weekly review" }));
    await user.click(screen.getByRole("menuitem", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "m1" }));
  });

  it("gives the Owner actions on others' meetings, nobody else, and none on past meetings", () => {
    const other = meeting({ organizer: { id: "u3", name: "Deepa Three" } });
    const owner = show({ role: "BOSS", result: page([other]) });
    expect(screen.getByRole("button", { name: /Actions for/ })).toBeTruthy();
    owner.unmount();
    const mgr = show({ role: "MANAGER", result: page([other]) });
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
    mgr.unmount();
    show({ when: "PAST" });
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
  });

  it("confirms, then cancels the meeting; success and failure toast", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Actions for Weekly review" }));
    await user.click(screen.getByRole("menuitem", { name: /Cancel meeting/ }));
    expect(screen.getByText("Cancel this meeting?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(cancel.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Actions for Weekly review" }));
    await user.click(screen.getByRole("menuitem", { name: /Cancel meeting/ }));
    await user.click(screen.getAllByRole("button", { name: "Cancel meeting" })[0]!);
    expect(cancel.mutate).toHaveBeenCalledWith("m1", expect.any(Object));
    const opts = cancel.mutate.mock.calls[0]![1] as { onSuccess: () => void; onError: (e: unknown) => void };
    opts.onError(new ApiError(409, ["Already cancelled."]));
    expect(toast.error).toHaveBeenCalledWith("Already cancelled.");
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Meeting cancelled.");
  });
});
