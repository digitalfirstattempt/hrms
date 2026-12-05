// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { RequirementSendDialog } from "./requirement-send-dialog";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  send: { isPending: false, error: null as unknown },
  people: [] as { id: string; name: string; role: string }[] | undefined,
  vendors: undefined as { items: { id: string; name: string; code: number }[]; total: number } | undefined,
  useVendorOptions: vi.fn(),
  success: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "MANAGER" }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: vi.fn() } }));
vi.mock("./queries", () => ({
  PICKER_SIZE: 8,
  useAssignMany: () => ({ mutate: mocks.mutate, ...mocks.send }),
  useAssignablePeople: () => ({ people: mocks.people, truncated: false, error: null }),
  useVendorOptions: (enabled: boolean, q: string) => {
    mocks.useVendorOptions(enabled, q);
    return { data: mocks.vendors, error: null };
  },
}));

const requirement = {
  id: "q1",
  assignments: [{ user: { id: "u3", name: "Deepa Already", role: "RECRUITER" } }],
} as unknown as Requirement;

function show(canShareVendors = true) {
  const onOpenChange = vi.fn();
  render(<RequirementSendDialog requirement={requirement} open onOpenChange={onOpenChange} canShareVendors={canShareVendors} />);
  return { onOpenChange, user: userEvent.setup() };
}

beforeEach(() => {
  installDomPolyfills();
  mocks.mutate.mockReset();
  mocks.success.mockReset();
  mocks.useVendorOptions.mockReset();
  mocks.send = { isPending: false, error: null };
  mocks.people = [
    { id: "u1", name: "Deepa One", role: "RECRUITER" },
    { id: "u2", name: "Deepa Two", role: "TL" },
    { id: "u3", name: "Deepa Already", role: "RECRUITER" },
  ];
  mocks.vendors = {
    items: [
      { id: "v1", name: "Deepa Staffing", code: 1 },
      { id: "v2", name: "Deepa Hire", code: 2 },
    ],
    total: 2,
  };
});
afterEach(cleanup);

describe("RequirementSendDialog", () => {
  it("lists only people not on the requirement yet", () => {
    show();
    const people = screen.getByRole("group", { name: /Team leads and recruiters/ });
    expect(within(people).getByRole("checkbox", { name: /Deepa One/ })).toBeTruthy();
    expect(within(people).queryByRole("checkbox", { name: /Deepa Already/ })).toBeNull();
  });

  it("sends the ticked people and vendors in one request with both lists", async () => {
    const { user } = show();
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Two/ }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][0]).toEqual({ userIds: ["u1", "u2"], vendorIds: ["v1"] });
  });

  it("shows chips of the chosen and a chip's remove button unticks it", async () => {
    const { user } = show();
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Hire/ }));
    const chips = screen.getByRole("list", { name: "Chosen" });
    expect(within(chips).getByText("Deepa One")).toBeTruthy();
    await user.click(within(chips).getByRole("button", { name: "Remove Deepa One" }));
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.mutate.mock.calls[0][0]).toEqual({ userIds: [], vendorIds: ["v2"] });
  });

  it("hides the vendor list and sends no vendors without the vendors assign permission", async () => {
    const { user } = show(false);
    expect(screen.queryByRole("group", { name: /Vendors/ })).toBeNull();
    expect(mocks.useVendorOptions).not.toHaveBeenCalled();
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.mutate.mock.calls[0][0]).toEqual({ userIds: ["u1"], vendorIds: [] });
  });

  it("disables Send while nothing is chosen", async () => {
    const { user } = show();
    const send = screen.getByRole("button", { name: /^Send$/ });
    expect(send).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    expect(send).toHaveProperty("disabled", false);
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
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
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.success).toHaveBeenCalledWith("Sent to 1 person and 2 vendors. 1 already on it.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("everyone already on it says nothing new was sent", async () => {
    mocks.mutate.mockImplementation((_body, options: { onSuccess: (r: unknown) => void }) =>
      options.onSuccess({ addedUserIds: [], skippedUserIds: ["u1"], addedVendorIds: [], skippedVendorIds: [] }),
    );
    const { user } = show();
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("button", { name: /^Send$/ }));
    expect(mocks.success).toHaveBeenCalledWith("Nothing new to send. 1 already on it.");
  });

  it("shows the empty hints when nothing is left to choose", () => {
    mocks.people = [];
    mocks.vendors = { items: [], total: 0 };
    show();
    expect(screen.getByText("No one left to assign.")).toBeTruthy();
    expect(screen.getByText("No active vendors.")).toBeTruthy();
  });
});
