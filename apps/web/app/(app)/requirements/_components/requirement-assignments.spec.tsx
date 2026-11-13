// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { RequirementAssignments } from "./requirement-assignments";

const queries = vi.hoisted(() => ({
  useAssign: vi.fn(),
  useUnassign: vi.fn(),
  useAssignablePeople: vi.fn(),
  PICKER_SIZE: 8,
}));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

const assign = vi.fn();
const unassign = vi.fn();
type Cbs = { onSuccess?: () => void; onError?: (e: unknown) => void };

const person = (id: string, name: string, role: string) => ({ id, name, role });
const assignment = (id: string, name: string, role: string, by = "u-boss", byName = "Deepa Owner") => ({
  user: { id, name, role },
  assignedBy: { id: by, name: byName },
  assignedAt: "2026-11-06T10:00:00.000Z",
});

type Over = {
  role?: string;
  assignments?: unknown[];
  people?: unknown[] | undefined;
  truncated?: boolean;
  canAssign?: boolean;
  assignPending?: boolean;
  unassignPending?: boolean;
  error?: Error | null;
};

function setup(over: Over = {}) {
  session.useCurrentUser.mockReturnValue({ id: "me", role: over.role ?? "MANAGER" });
  queries.useAssignablePeople.mockReturnValue({
    people: "people" in over ? over.people : [person("u2", "Deepa Recruiter", "RECRUITER"), person("u3", "Deepa Lead", "TL")],
    truncated: over.truncated ?? false,
    error: over.error ?? null,
  });
  queries.useAssign.mockReturnValue({ mutate: assign, isPending: over.assignPending ?? false });
  queries.useUnassign.mockReturnValue({ mutate: unassign, isPending: over.unassignPending ?? false });
  const requirement = { id: "r1", assignments: over.assignments ?? [] };
  render(<RequirementAssignments requirement={requirement as unknown as Requirement} canAssign={over.canAssign ?? true} />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  assign.mockReset();
  unassign.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(cleanup);

describe("Requirement assignments", () => {
  it("says no one is assigned yet", () => {
    setup();
    expect(screen.getByText("No one is assigned yet.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Assigned/ }).textContent).toContain("(0)");
  });

  it("lists who is assigned with role, who assigned them, and marks the caller", () => {
    setup({ assignments: [assignment("u2", "Deepa Recruiter", "RECRUITER"), assignment("me", "Deepa Manager", "MANAGER", "me", "Deepa Manager")] });
    expect(screen.getByText(/Deepa Recruiter/)).toBeTruthy();
    expect(screen.getByText(/· Recruiter/)).toBeTruthy();
    expect(screen.getByText(/By Deepa Owner/)).toBeTruthy();
    expect(screen.getByText(/^Deepa Manager \(you\)/)).toBeTruthy();
    expect(screen.getByText(/^By Deepa Manager \(you\)/)).toBeTruthy();
  });

  it("gives a reader the list and no remove buttons or assign form", () => {
    setup({ canAssign: false, assignments: [assignment("u2", "Deepa Recruiter", "RECRUITER")] });
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Assign" })).toBeNull();
  });

  it("offers Remove only for people the caller may assign, unless Owner", () => {
    setup({ assignments: [assignment("u2", "Deepa Recruiter", "RECRUITER"), assignment("u9", "Deepa Elsewhere", "RECRUITER")] });
    expect(screen.getByRole("button", { name: "Remove Deepa Recruiter" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove Deepa Elsewhere" })).toBeNull();
  });

  it("lets the Owner remove anyone", () => {
    setup({ role: "BOSS", assignments: [assignment("u9", "Deepa Elsewhere", "RECRUITER")] });
    expect(screen.getByRole("button", { name: "Remove Deepa Elsewhere" })).toBeTruthy();
  });

  it("shows every Remove button when the person list is truncated", () => {
    setup({ truncated: true, assignments: [assignment("u9", "Deepa Elsewhere", "RECRUITER")] });
    expect(screen.getByRole("button", { name: "Remove Deepa Elsewhere" })).toBeTruthy();
  });

  it("confirms before removing, then removes and toasts", async () => {
    unassign.mockImplementation((_id: string, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup({ assignments: [assignment("u2", "Deepa Recruiter", "RECRUITER")] });
    await user.click(screen.getByRole("button", { name: "Remove Deepa Recruiter" }));
    expect(screen.getByRole("heading", { name: "Remove Deepa Recruiter?" })).toBeTruthy();
    expect(unassign).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^Remove$/ }));
    expect(unassign.mock.calls[0]?.[0]).toBe("u2");
    expect(toast.success).toHaveBeenCalledWith("Deepa Recruiter removed.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels the removal", async () => {
    const user = setup({ assignments: [assignment("u2", "Deepa Recruiter", "RECRUITER")] });
    await user.click(screen.getByRole("button", { name: "Remove Deepa Recruiter" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(unassign).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes the removal confirm with Escape", async () => {
    const user = setup({ assignments: [assignment("u2", "Deepa Recruiter", "RECRUITER")] });
    await user.click(screen.getByRole("button", { name: "Remove Deepa Recruiter" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(unassign).not.toHaveBeenCalled();
  });

  it("shows the API's message when removing is refused", async () => {
    unassign.mockImplementation((_id: string, cbs: Cbs) => cbs.onError?.(new ApiError(403, ["Not in your line."])));
    const user = setup({ assignments: [assignment("u2", "Deepa Recruiter", "RECRUITER")] });
    await user.click(screen.getByRole("button", { name: "Remove Deepa Recruiter" }));
    await user.click(screen.getByRole("button", { name: /^Remove$/ }));
    expect(toast.error).toHaveBeenCalledWith("Not in your line.");
  });

  it("shows a Removing label while the request runs", async () => {
    const user = setup({ unassignPending: true, assignments: [assignment("u2", "Deepa Recruiter", "RECRUITER")] });
    await user.click(screen.getByRole("button", { name: "Remove Deepa Recruiter" }));
    expect((screen.getByRole("button", { name: "Removing…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps Assign off until someone is picked, then assigns the pick", async () => {
    assign.mockImplementation((_id: string, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup();
    const button = screen.getByRole("button", { name: "Assign" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: /Deepa Recruiter/ }));
    expect(button.disabled).toBe(false);
    await user.click(button);
    expect(assign.mock.calls[0]?.[0]).toBe("u2");
    expect(toast.success).toHaveBeenCalledWith("Deepa Recruiter assigned.");
    expect((screen.getByRole("button", { name: "Assign" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("strips (you) from the toast when the caller assigns themselves", async () => {
    assign.mockImplementation((_id: string, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup({ people: [person("me", "Deepa Manager", "MANAGER")] });
    await user.click(screen.getByRole("button", { name: /Deepa Manager \(you\)/ }));
    await user.click(screen.getByRole("button", { name: "Assign" }));
    expect(toast.success).toHaveBeenCalledWith("Deepa Manager assigned.");
  });

  it("does not offer people who are already assigned", () => {
    setup({ assignments: [assignment("u2", "Deepa Recruiter", "RECRUITER")] });
    expect(screen.queryByRole("button", { name: /^Deepa Recruiter/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Deepa Lead/ })).toBeTruthy();
  });

  it("shows the API's message when assigning is refused", async () => {
    assign.mockImplementation((_id: string, cbs: Cbs) => cbs.onError?.(new ApiError(409, ["Already assigned."])));
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Deepa Lead/ }));
    await user.click(screen.getByRole("button", { name: "Assign" }));
    expect(toast.error).toHaveBeenCalledWith("Already assigned.");
  });

  it("shows Assigning while the request runs", () => {
    setup({ assignPending: true });
    expect((screen.getByRole("button", { name: "Assigning…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not assign when the form is submitted with nobody picked", async () => {
    const user = setup();
    await user.type(screen.getByRole("searchbox"), "{Enter}");
    expect(assign).not.toHaveBeenCalled();
  });

  it("replaces the picker with a note once 50 people are assigned", () => {
    const many = Array.from({ length: 50 }, (_, i) => assignment(`x${i}`, `Deepa ${i}`, "RECRUITER"));
    setup({ assignments: many });
    expect(screen.getByText("A requirement can have at most 50 people assigned.")).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("explains an empty picker, a too-large one and a failed one", () => {
    setup({ people: [] });
    expect(screen.getByText("No one left to assign.")).toBeTruthy();
    cleanup();
    setup({ people: [], truncated: true });
    expect(screen.getByText("There are too many people to list. Search by name.")).toBeTruthy();
    cleanup();
    setup({ people: undefined, error: new ApiError(500, ["People are unavailable."]) });
    expect(screen.getByText("People are unavailable.")).toBeTruthy();
  });

  it("says nobody matches a search", async () => {
    const user = setup();
    queries.useAssignablePeople.mockReturnValue({ people: [], truncated: false, error: null });
    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(await screen.findByText("No one you can assign matches.")).toBeTruthy();
  });
});
