// @vitest-environment jsdom
import { canAccess, findNavItem, ROLES, type Role } from "@fa/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leaveBlocked } from "@/lib/leave-guard";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientNewPage } from "./client-new-page";
import type { Client } from "./queries";

const mocks = vi.hoisted(() => ({
  role: "MANAGER" as Role,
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
vi.mock("./client-wizard-form", () => ({
  ClientWizardForm: (props: {
    breadcrumb: readonly { label: string; href: string }[];
    onCancel: () => void;
    onSaved: (client: Client) => void;
    onBack?: (href: string) => void;
    onDirty?: (dirty: boolean) => void;
  }) => (
    <div>
      <p>Client form</p>
      <p>Crumbs {props.breadcrumb.map((c) => `${c.label}=${c.href}`).join(" > ")}</p>
      <button type="button" onClick={() => props.onDirty?.(true)}>
        Type
      </button>
      <button type="button" onClick={props.onCancel}>
        Cancel
      </button>
      <button type="button" onClick={() => props.onBack?.("/clients")}>
        Back
      </button>
      <button type="button" onClick={() => props.onSaved({ id: "c9", name: "Deepa Textiles" } as Client)}>
        Save
      </button>
    </div>
  ),
}));

const OPENS_CLIENTS = ROLES.filter((role) => {
  const item = findNavItem("clients", role);
  return item !== undefined && canAccess(role, item);
});
const NOT_CLIENTS = ROLES.filter((role) => !OPENS_CLIENTS.includes(role));

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "MANAGER";
  mocks.canCreate = true;
  for (const fn of [mocks.push, mocks.replace, mocks.beforeUnload, mocks.can]) fn.mockReset();
});
afterEach(cleanup);

describe("ClientNewPage access", () => {
  it("has roles on both sides of the Clients nav check", () => {
    expect(OPENS_CLIENTS).toContain("MANAGER");
    expect(NOT_CLIENTS.length).toBeGreaterThan(0);
  });

  it.each(OPENS_CLIENTS)("shows the form to %s, checked against clients.create", (role) => {
    mocks.role = role;
    render(<ClientNewPage />);
    expect(screen.getByText("Client form")).toBeTruthy();
    expect(mocks.can).toHaveBeenCalledWith("clients", "create");
  });

  it.each(NOT_CLIENTS)("shows No access to %s, who cannot open Clients", (role) => {
    mocks.role = role;
    render(<ClientNewPage />);
    expect(screen.queryByText("Client form")).toBeNull();
  });

  it("shows No access to a role whose create permission is switched off", () => {
    mocks.canCreate = false;
    render(<ClientNewPage />);
    expect(screen.getByRole("heading", { name: "No access" })).toBeTruthy();
    expect(screen.getByText(/can't add clients/)).toBeTruthy();
    expect(screen.queryByText("Client form")).toBeNull();
  });
});

describe("ClientNewPage", () => {
  it("puts the page under Clients in the breadcrumb, linked to the list", () => {
    render(<ClientNewPage />);
    expect(screen.getByText("Crumbs Clients=/clients")).toBeTruthy();
  });

  it("goes to the list with the new client open after save, and drops the leave guard", async () => {
    const user = userEvent.setup();
    render(<ClientNewPage />);
    await user.click(screen.getByRole("button", { name: "Type" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/clients?open=c9");
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves at once on Cancel and Back while nothing is typed", async () => {
    const user = userEvent.setup();
    render(<ClientNewPage />);
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(mocks.push).toHaveBeenCalledTimes(2);
    expect(mocks.push).toHaveBeenLastCalledWith("/clients");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks before Cancel or Back throw typed text away and guards the browser close", async () => {
    const user = userEvent.setup();
    render(<ClientNewPage />);
    await user.click(screen.getByRole("button", { name: "Type" }));
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Discard this client?")).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/clients");
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
  });

  it("asks before a sidebar link or the command menu throw typed text away", async () => {
    const user = userEvent.setup();
    render(<ClientNewPage />);
    const sidebar = document.createElement("a");
    sidebar.href = "/candidates";
    sidebar.textContent = "Candidates";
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

  it("asks on the browser's Back while something is typed", async () => {
    const user = userEvent.setup();
    render(<ClientNewPage />);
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
