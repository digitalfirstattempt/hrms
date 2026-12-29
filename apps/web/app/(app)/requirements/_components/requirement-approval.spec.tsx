// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Requirement } from "./queries";
import { RequirementApproval } from "./requirement-approval";

const mocks = vi.hoisted(() => ({ role: "MANAGER" }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("./queries", () => ({ useRequirementApproval: () => ({ mutate: vi.fn(), isPending: false, isError: false }) }));

const show = (over: Partial<Requirement>, { canSubmit = true, archived = false } = {}) =>
  render(<RequirementApproval requirement={{ id: "r1", title: "Deepa Role", approvalStatus: "PENDING", approvalAskedByMe: false, approvalNote: null, ...over } as Requirement} canSubmit={canSubmit} archived={archived} />);
const button = (name: string) => screen.queryByRole("button", { name });

beforeEach(() => {
  mocks.role = "MANAGER";
});
afterEach(cleanup);

describe("RequirementApproval (T-2567)", () => {
  it("offers no decision to the Manager who submitted it, and says why", () => {
    show({ approvalAskedByMe: true });
    expect(button("Approve")).toBeNull();
    expect(button("Reject")).toBeNull();
    expect(screen.getByText("Waiting for the Owner to approve it. You submitted it, so you cannot approve it yourself.")).toBeTruthy();
  });

  it("lets a Manager decide someone else's request", () => {
    show({});
    expect(button("Approve")).toBeTruthy();
    expect(button("Reject")).toBeTruthy();
    expect(screen.getByText("Waiting for the Owner or the client's Manager to approve it.")).toBeTruthy();
  });

  it("lets the Owner decide their own request", () => {
    mocks.role = "BOSS";
    show({ approvalAskedByMe: true });
    expect(button("Approve")).toBeTruthy();
    expect(screen.queryByText(/You submitted it/)).toBeNull();
  });

  it.each([
    ["NOT_SUBMITTED", /must submit it for approval before it can go to vendors/],
    ["REJECTED", /can fix it and submit it again/],
  ] as const)("tells a Team Lead who submits a %s job, with no button", (approvalStatus, text) => {
    mocks.role = "TL";
    show({ approvalStatus }, { canSubmit: false });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("gives a Manager the button on a job not submitted, and none on an archived one", () => {
    show({ approvalStatus: "NOT_SUBMITTED" });
    expect(button("Submit for approval")).toBeTruthy();
    expect(screen.getByText(/^Not released yet. Submit it for approval/)).toBeTruthy();
    cleanup();
    show({ approvalStatus: "NOT_SUBMITTED" }, { archived: true });
    expect(screen.queryByRole("button")).toBeNull();
  });
});
