// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { RequirementRemoveDialog } from "./requirement-remove-dialog";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  remove: { isPending: false, error: null as unknown },
  success: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "MANAGER" }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: vi.fn() } }));
vi.mock("./queries", () => ({ useUnassignMany: () => ({ mutate: mocks.mutate, ...mocks.remove }) }));

const person = (id: string, name: string, role: string) => ({ user: { id, name, role } });
const requirement = {
  id: "q1",
  assignments: [person("u1", "Deepa One", "RECRUITER"), person("u2", "Deepa Two", "TL"), person("me", "Deepa Me", "TL"), person("u4", "Deepa Far", "RECRUITER")],
} as unknown as Requirement;

function show(removable = new Set(["u1", "u2", "me"])) {
  const onOpenChange = vi.fn();
  render(<RequirementRemoveDialog requirement={requirement} removable={removable} open onOpenChange={onOpenChange} />);
  return { onOpenChange, user: userEvent.setup() };
}

beforeEach(() => {
  installDomPolyfills();
  mocks.mutate.mockReset();
  mocks.success.mockReset();
  mocks.remove = { isPending: false, error: null };
});
afterEach(cleanup);

describe("RequirementRemoveDialog (T-2454)", () => {
  it("lists only the assignees the caller may remove, and names their own row (you)", () => {
    show();
    const group = screen.getByRole("group", { name: /Assigned/ });
    expect(within(group).getByRole("checkbox", { name: /Deepa One/ })).toBeTruthy();
    expect(within(group).getByRole("checkbox", { name: /Deepa Me \(you\)/ })).toBeTruthy();
    expect(within(group).queryByRole("checkbox", { name: /Deepa Far/ })).toBeNull();
  });

  it("sends the ticked people in one request, says how many came off, and closes", async () => {
    mocks.mutate.mockImplementation((_body, options: { onSuccess: (r: unknown) => void }) =>
      options.onSuccess({ removedUserIds: ["u1", "u2"], skippedUserIds: [], removedVendorIds: [], skippedVendorIds: [] }),
    );
    const { user, onOpenChange } = show();
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Two/ }));
    expect(screen.getByText("(2 chosen)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Remove$/ }));
    expect(mocks.mutate.mock.calls[0]?.[0]).toEqual({ userIds: ["u1", "u2"] });
    expect(mocks.success).toHaveBeenCalledWith("2 people removed.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("says one person, and that no one was on it when everyone had gone already", async () => {
    mocks.mutate
      .mockImplementationOnce((_b, o: { onSuccess: (r: unknown) => void }) => o.onSuccess({ removedUserIds: ["u1"] }))
      .mockImplementationOnce((_b, o: { onSuccess: (r: unknown) => void }) => o.onSuccess({ removedUserIds: [] }));
    const { user } = show();
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("button", { name: /^Remove$/ }));
    expect(mocks.success).toHaveBeenLastCalledWith("1 person removed.");
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("button", { name: /^Remove$/ }));
    expect(mocks.success).toHaveBeenLastCalledWith("No one was on it any more.");
  });

  it("disables Remove while nothing is ticked, and while the request runs", async () => {
    const { user } = show();
    const button = screen.getByRole("button", { name: /^Remove$/ });
    expect(button).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    expect(button).toHaveProperty("disabled", false);
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    expect(button).toHaveProperty("disabled", true);
    cleanup();
    mocks.remove = { isPending: true, error: null };
    show();
    expect(screen.getByRole("button", { name: /Removing/ })).toHaveProperty("disabled", true);
  });

  it("never sends when nothing is ticked, even on Enter", async () => {
    const { user } = show();
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    screen.getByRole("form", { name: "Remove many" }).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's sentence when the removal is refused", () => {
    mocks.remove = { isPending: false, error: new ApiError(400, ["Choose an active team lead or recruiter from your own team."]) };
    show();
    expect(screen.getByText("Choose an active team lead or recruiter from your own team.")).toBeTruthy();
  });

  it("says no one can be removed when the caller reaches none of them", () => {
    show(new Set());
    expect(screen.getByText("No one you can remove.")).toBeTruthy();
  });

  it("Cancel clears the ticks and closes", async () => {
    const { user, onOpenChange } = show();
    await user.click(screen.getByRole("checkbox", { name: /Deepa One/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});
