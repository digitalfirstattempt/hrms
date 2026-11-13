// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MeetingFormSheet } from "./meeting-form-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null; isError: boolean };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null, isError: false });
const q = vi.hoisted(() => ({ useAssignees: vi.fn(), useCreateMeeting: vi.fn(), useUpdateMeeting: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-11-13" }));

let create: Mutation;
let update: Mutation;
const onOpenChange = vi.fn();

const person = (id: string, name: string, role = "RECRUITER") => ({ id, name, role, designation: null });
const people = (items: unknown[], total = items.length) => ({ data: { items, total, page: 1, pageSize: 100 }, isPending: false });
const meeting = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  title: "Weekly review",
  // 04:30 UTC is 10:00 in India
  startsAt: "2026-11-20T04:30:00.000Z",
  endsAt: "2026-11-20T05:30:00.000Z",
  location: "Room 2",
  notes: "Agenda text",
  organizer: { id: "me", name: "Deepa Me" },
  attendees: [{ id: "u9", name: "Deepa Hidden", role: "RECRUITER" }],
  ...over,
});

function show(m?: unknown, result: unknown = people([person("me", "Deepa Me", "MANAGER"), person("u2", "Deepa Two")])) {
  q.useAssignees.mockReturnValue(result);
  return render(<MeetingFormSheet open onOpenChange={onOpenChange} meeting={m as never} meId="me" />);
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  q.useCreateMeeting.mockReturnValue(create);
  q.useUpdateMeeting.mockReturnValue(update);
});
afterEach(cleanup);

describe("MeetingFormSheet create", () => {
  it("starts with today, 10:00 to 10:30, and lists everyone except me", () => {
    show();
    expect(screen.getByText("Schedule meeting", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    expect((screen.getByLabelText(/^Date/) as HTMLInputElement).value).toBe("2026-11-13");
    expect((screen.getByLabelText(/^Starts/) as HTMLInputElement).value).toBe("10:00");
    expect((screen.getByLabelText(/^Ends/) as HTMLInputElement).value).toBe("10:30");
    expect(screen.queryByText("Deepa Me")).toBeNull();
    expect(screen.getByText("(0 chosen)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Schedule meeting" }).hasAttribute("disabled")).toBe(true);
  });

  it("sends India-time instants and the chosen invitees, then toasts and closes", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Title/), "Hiring sync");
    await user.type(screen.getByLabelText("Place or link"), "Meet link");
    await user.type(screen.getByLabelText("Agenda"), "CV review");
    await user.click(screen.getByRole("checkbox"));
    expect(screen.getByText("(1 chosen)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Schedule meeting" }));
    expect(create.mutate).toHaveBeenCalledWith(
      {
        title: "Hiring sync",
        startsAt: "2026-11-13T04:30:00.000Z",
        endsAt: "2026-11-13T05:00:00.000Z",
        location: "Meet link",
        notes: "CV review",
        attendeeIds: ["u2"],
      },
      expect.any(Object),
    );
    (create.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Meeting scheduled. Invitations sent.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends null for an empty place and agenda and lets an invitee be unticked", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Title/), "Quick");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("button", { name: "Schedule meeting" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Schedule meeting" }));
    expect(create.mutate.mock.calls[0]![0]).toMatchObject({ location: null, notes: null, attendeeIds: ["u2"] });
  });

  it("shows the API error and a saving state", () => {
    create.error = new ApiError(400, ["The meeting must end after it starts."]);
    create.isError = true;
    create.isPending = true;
    show();
    expect(screen.getByText("The meeting must end after it starts.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });

  it("says when there is no one to invite and while people load", () => {
    const view = show(undefined, people([person("me", "Deepa Me")]));
    expect(screen.getByText("No one in your team to invite.")).toBeTruthy();
    view.unmount();
    show(undefined, { data: undefined, isPending: true });
    expect(screen.getByText("Loading people…")).toBeTruthy();
  });

  it("offers a search when the team is bigger than the page and passes it to the query", () => {
    show(undefined, people([person("u2", "Deepa Two")], 150));
    fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "Dee" } });
    expect(q.useAssignees).toHaveBeenLastCalledWith("Dee", 100);
  });

  it("Cancel closes the sheet", async () => {
    show();
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("MeetingFormSheet edit", () => {
  it("fills the form from the meeting in India time and keeps hidden invitees removable", async () => {
    const user = userEvent.setup();
    show(meeting());
    expect(screen.getByText("Edit meeting", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    expect((screen.getByLabelText(/^Title/) as HTMLInputElement).value).toBe("Weekly review");
    expect((screen.getByLabelText(/^Date/) as HTMLInputElement).value).toBe("2026-11-20");
    expect((screen.getByLabelText(/^Starts/) as HTMLInputElement).value).toBe("10:00");
    expect((screen.getByLabelText(/^Ends/) as HTMLInputElement).value).toBe("11:00");
    expect(screen.getByText("Deepa Hidden")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate).toHaveBeenCalledWith(
      {
        id: "m1",
        body: {
          title: "Weekly review",
          startsAt: "2026-11-20T04:30:00.000Z",
          endsAt: "2026-11-20T05:30:00.000Z",
          location: "Room 2",
          notes: "Agenda text",
          attendeeIds: ["u9"],
        },
      },
      expect.any(Object),
    );
    (update.mutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Meeting updated.");
  });

  it("handles a meeting with no place or agenda", () => {
    show(meeting({ location: null, notes: null }));
    expect((screen.getByLabelText("Place or link") as HTMLInputElement).value).toBe("");
  });
});
