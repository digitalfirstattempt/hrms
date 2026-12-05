// @vitest-environment jsdom
import { RECRUITING_ROLES, type Role } from "@fa/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leaveBlocked } from "@/lib/leave-guard";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateNewPage } from "./candidate-new-page";
import type { Candidate } from "./queries";

const mocks = vi.hoisted(() => ({
  role: "RECRUITER" as Role,
  canCreate: true,
  push: vi.fn(),
  // A page that was dirty leaves with `replace`: it swaps the leave guard's own history entry (T-2395).
  replace: vi.fn(),
  beforeUnload: vi.fn(),
  can: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }) }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", name: "Deepa", role: mocks.role }) }));
vi.mock("@/lib/before-unload", () => ({ useBeforeUnload: mocks.beforeUnload }));
vi.mock("@/lib/permissions", () => ({
  useCan: (module: string, action: string) => {
    mocks.can(module, action);
    return mocks.canCreate;
  },
}));
// The form has its own spec; here it is a stub that exposes the page's callbacks.
vi.mock("./candidate-wizard-form", () => ({
  CandidateWizardForm: (props: {
    breadcrumb: readonly { label: string; href: string }[];
    onCancel: () => void;
    onSaved: (candidate: Candidate) => void;
    onBack?: (href: string) => void;
    onDirty?: (dirty: boolean) => void;
    canPutForward?: boolean;
  }) => (
    <div>
      <p>Candidate form</p>
      <p>Put forward {String(props.canPutForward)}</p>
      <p>Crumbs {props.breadcrumb.map((c) => `${c.label}=${c.href}`).join(" > ")}</p>
      <button type="button" onClick={() => props.onDirty?.(true)}>
        Type
      </button>
      <button type="button" onClick={props.onCancel}>
        Cancel
      </button>
      <button type="button" onClick={() => props.onBack?.("/candidates")}>
        Back
      </button>
      <button type="button" onClick={() => props.onSaved({ id: "c9", name: "Deepa" } as Candidate)}>
        Save
      </button>
    </div>
  ),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "RECRUITER";
  mocks.canCreate = true;
  for (const fn of [mocks.push, mocks.replace, mocks.beforeUnload, mocks.can]) fn.mockReset();
});
afterEach(cleanup);

describe("CandidateNewPage access", () => {
  it.each(RECRUITING_ROLES)("shows the form to %s, checked against candidates.create", (role) => {
    mocks.role = role;
    render(<CandidateNewPage />);
    expect(screen.getByText("Candidate form")).toBeTruthy();
    expect(mocks.can).toHaveBeenCalledWith("candidates", "create");
    // A recruiting role may put the new candidate forward, so the wizard shows the candidate status (T-2442).
    expect(screen.getByText("Put forward true")).toBeTruthy();
  });

  it("shows No access to a role that cannot open Candidates", () => {
    mocks.role = "ACCOUNTS";
    render(<CandidateNewPage />);
    expect(screen.queryByText("Candidate form")).toBeNull();
    expect(screen.getByRole("heading", { name: "No access" })).toBeTruthy();
  });

  it("shows No access to a role whose create permission is switched off", () => {
    mocks.canCreate = false;
    render(<CandidateNewPage />);
    expect(screen.getByRole("heading", { name: "No access" })).toBeTruthy();
    expect(screen.getByText(/can't add candidates/)).toBeTruthy();
    expect(screen.queryByText("Candidate form")).toBeNull();
  });
});

describe("CandidateNewPage", () => {
  it("puts the page under Candidates in the breadcrumb, linked to the list", () => {
    render(<CandidateNewPage />);
    expect(screen.getByText("Crumbs Candidates=/candidates")).toBeTruthy();
  });

  it("goes to the list with the new candidate open after save, and drops the leave guard", async () => {
    const user = userEvent.setup();
    render(<CandidateNewPage />);
    await user.click(screen.getByRole("button", { name: "Type" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/candidates?candidate=c9");
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves at once on Cancel and Back while nothing is typed", async () => {
    const user = userEvent.setup();
    render(<CandidateNewPage />);
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(mocks.push).toHaveBeenCalledTimes(2);
    expect(mocks.push).toHaveBeenLastCalledWith("/candidates");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks before Cancel or Back throw typed text away and guards the browser close (T-2386b)", async () => {
    const user = userEvent.setup();
    render(<CandidateNewPage />);
    await user.click(screen.getByRole("button", { name: "Type" }));
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/candidates");
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
  });

  it("asks before a sidebar link, the command menu or the browser's Back throw typed text away (T-2395)", async () => {
    const user = userEvent.setup();
    render(<CandidateNewPage />);
    const sidebar = document.createElement("a");
    sidebar.href = "/clients";
    sidebar.textContent = "Clients";
    document.body.append(sidebar);
    // jsdom cannot navigate; a click the guard lets through is cancelled here, after the guard has seen it.
    const stay = (event: Event) => event.preventDefault();
    window.addEventListener("click", stay);
    try {
      await user.click(sidebar);
      expect(screen.queryByRole("dialog")).toBeNull();

      await user.click(screen.getByRole("button", { name: "Type" }));
      await user.click(sidebar);
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(screen.getByText("Discard this candidate?")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(mocks.replace).not.toHaveBeenCalled();

      act(() => {
        expect(leaveBlocked("/reports")).toBe(true);
      });
      await user.click(screen.getByRole("button", { name: "Discard" }));
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/reports");
    } finally {
      window.removeEventListener("click", stay);
      sidebar.remove();
    }
  });

  it("asks on the browser's Back while something is typed (T-2395)", async () => {
    const user = userEvent.setup();
    render(<CandidateNewPage />);
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Type" }));
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
