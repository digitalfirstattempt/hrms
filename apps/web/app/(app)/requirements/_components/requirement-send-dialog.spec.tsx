// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { closeDropdown, openRecipientPicker } from "@/lib/testing/paged-picker";
import type { Requirement } from "./queries";
import { RequirementSendDialog } from "./requirement-send-dialog";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  send: { isPending: false, error: null as unknown },
  people: [] as { id: string; name: string; role: string }[],
  vendors: [] as { id: string; name: string; code: number }[],
  peopleHook: vi.fn(),
  vendorHook: vi.fn(),
  morePeople: vi.fn(),
  moreVendors: vi.fn(),
  hasMorePeople: false,
  hasMoreVendors: false,
  success: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "MANAGER" }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: vi.fn() } }));
/** A paged query as `pagedPicker` reads it: one page of `items`, and whether another follows. */
const paged = (items: unknown[], hasNextPage: boolean, fetchNextPage: () => void) => ({
  data: { pages: [{ items }] },
  error: null,
  isPending: false,
  hasNextPage,
  fetchNextPage,
  isFetchingNextPage: false,
});
vi.mock("./queries", () => ({
  useAssignMany: () => ({ mutate: mocks.mutate, ...mocks.send }),
  useAssignablePeopleOptions: (enabled: boolean, q: string, requirementId?: string) => {
    mocks.peopleHook(enabled, q, requirementId);
    return paged(mocks.people, mocks.hasMorePeople, mocks.morePeople);
  },
  useVendorPickerOptions: (enabled: boolean, q: string) => {
    mocks.vendorHook(enabled, q);
    return paged(mocks.vendors, mocks.hasMoreVendors, mocks.moreVendors);
  },
}));

const requirement = {
  id: "q1",
  assignments: [{ user: { id: "u3", name: "Deepa Already", role: "RECRUITER" } }],
} as unknown as Requirement;

const PEOPLE = /Team leads and recruiters/;
const VENDORS = /^Vendors/;
/** Opens one drop-down, ticks one row and closes it again: only one drop-down is open at a time. */
async function tick(group: RegExp, name: RegExp) {
  openRecipientPicker(group);
  fireEvent.click(await screen.findByRole("checkbox", { name }));
  closeDropdown();
}

function show(canShareVendors = true) {
  const onOpenChange = vi.fn();
  render(<RequirementSendDialog requirement={requirement} open onOpenChange={onOpenChange} canShareVendors={canShareVendors} />);
  return { onOpenChange, user: userEvent.setup() };
}

beforeEach(() => {
  installDomPolyfills();
  mocks.mutate.mockReset();
  mocks.success.mockReset();
  mocks.peopleHook.mockReset();
  mocks.vendorHook.mockReset();
  mocks.morePeople.mockReset();
  mocks.moreVendors.mockReset();
  mocks.hasMorePeople = false;
  mocks.hasMoreVendors = false;
  mocks.send = { isPending: false, error: null };
  mocks.people = [
    { id: "u1", name: "Deepa One", role: "RECRUITER" },
    { id: "u2", name: "Deepa Two", role: "TL" },
  ];
  mocks.vendors = [
    { id: "v1", name: "Deepa Staffing", code: 1 },
    { id: "v2", name: "Deepa Hire", code: 2 },
  ];
});
afterEach(cleanup);

describe("RequirementSendDialog", () => {
  it("asks for the people not on this requirement yet (the API leaves them out) and lists them when opened", () => {
    show();
    openRecipientPicker(PEOPLE);
    expect(within(screen.getByRole("list", { name: "Team leads and recruiters choices" })).getByRole("checkbox", { name: /Deepa One/ })).toBeTruthy();
    expect(mocks.peopleHook).toHaveBeenCalledWith(true, "", "q1");
  });

  it("shows Show more under a list with another page and loads it, for people and for vendors", async () => {
    mocks.hasMorePeople = true;
    mocks.hasMoreVendors = true;
    const { user } = show();
    openRecipientPicker(PEOPLE);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(mocks.morePeople).toHaveBeenCalledTimes(1);
    expect(mocks.moreVendors).not.toHaveBeenCalled();
    closeDropdown();
    openRecipientPicker(VENDORS);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(mocks.moreVendors).toHaveBeenCalledTimes(1);
  });

  it("shows no Show more on the last page", () => {
    show();
    openRecipientPicker(PEOPLE);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("keeps what is ticked when a search changes the list", async () => {
    const { user } = show();
    await tick(PEOPLE, /Deepa One/);
    mocks.people = [{ id: "u9", name: "Deepa Nine", role: "RECRUITER" }];
    openRecipientPicker(PEOPLE);
    await user.type(screen.getByRole("searchbox", { name: "Search people" }), "9");
    await screen.findByRole("checkbox", { name: /Deepa Nine/ });
    closeDropdown();
    expect(within(screen.getByRole("list", { name: "Chosen" })).getByText("Deepa One")).toBeTruthy();
  });

  it("sends the ticked people and vendors in one request with both lists", async () => {
    const { user } = show();
    await tick(PEOPLE, /Deepa One/);
    await tick(PEOPLE, /Deepa Two/);
    await tick(VENDORS, /Deepa Staffing/);
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][0]).toEqual({ userIds: ["u1", "u2"], vendorIds: ["v1"] });
  });

  it("shows chips of the chosen and a chip's remove button unticks it", async () => {
    const { user } = show();
    await tick(PEOPLE, /Deepa One/);
    await tick(VENDORS, /Deepa Hire/);
    const chips = screen.getByRole("list", { name: "Chosen" });
    expect(within(chips).getByText("Deepa One")).toBeTruthy();
    await user.click(within(chips).getByRole("button", { name: "Remove Deepa One" }));
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.mutate.mock.calls[0][0]).toEqual({ userIds: [], vendorIds: ["v2"] });
  });

  it("hides the vendor list and sends no vendors without the vendors assign permission", async () => {
    const { user } = show(false);
    expect(screen.queryByRole("group", { name: /Vendors/ })).toBeNull();
    expect(mocks.vendorHook).not.toHaveBeenCalled();
    await tick(PEOPLE, /Deepa One/);
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.mutate.mock.calls[0][0]).toEqual({ userIds: ["u1"], vendorIds: [] });
  });

  it("disables Send while nothing is chosen", async () => {
    const { user } = show();
    const send = screen.getByRole("button", { name: /^Send$/ });
    expect(send).toHaveProperty("disabled", true);
    await tick(PEOPLE, /Deepa One/);
    expect(send).toHaveProperty("disabled", false);
    await tick(PEOPLE, /Deepa One/);
    expect(send).toHaveProperty("disabled", true);
  });

  it("disables Send while the request runs", () => {
    mocks.send = { isPending: true, error: null };
    show();
    expect(screen.getByRole("button", { name: /Sending/ })).toHaveProperty("disabled", true);
  });

  it("shows the API's sentence when the send is refused", () => {
    mocks.send = {
      isPending: false,
      error: new ApiError(400, ["Choose an active team lead or recruiter from your own team."]),
    };
    show();
    expect(screen.getByText("Choose an active team lead or recruiter from your own team.")).toBeTruthy();
  });

  it("on success says what was sent and what was already on it, and closes", async () => {
    mocks.mutate.mockImplementation((_body, options: { onSuccess: (r: unknown) => void }) =>
      options.onSuccess({ addedUserIds: ["u1"], skippedUserIds: [], addedVendorIds: ["v1", "v2"], skippedVendorIds: ["v9"] }),
    );
    const { user, onOpenChange } = show();
    await tick(PEOPLE, /Deepa One/);
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.success).toHaveBeenCalledWith("Sent to 1 person and 2 vendors. 1 already on it.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("everyone already on it says nothing new was sent", async () => {
    mocks.mutate.mockImplementation((_body, options: { onSuccess: (r: unknown) => void }) =>
      options.onSuccess({ addedUserIds: [], skippedUserIds: ["u1"], addedVendorIds: [], skippedVendorIds: [] }),
    );
    const { user } = show();
    await tick(PEOPLE, /Deepa One/);
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.success).toHaveBeenCalledWith("Nothing new to send. 1 already on it.");
  });

  it("shows the empty hints when nothing is left to choose", () => {
    mocks.people = [];
    mocks.vendors = [];
    show();
    openRecipientPicker(PEOPLE);
    expect(screen.getByText("No one left to assign.")).toBeTruthy();
    closeDropdown();
    openRecipientPicker(VENDORS);
    expect(screen.getByText("No active vendors.")).toBeTruthy();
  });
});
