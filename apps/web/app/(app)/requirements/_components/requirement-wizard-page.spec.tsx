// @vitest-environment jsdom
import type { PermissionAction, PermissionModule } from "@fa/shared";
import type { Role } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { RequirementWizardPage } from "./requirement-wizard-page";

const mocks = vi.hoisted(() => ({
  /** Actions the Owner blocked for this person, as `module.action`. */
  blocked: [] as string[],
  role: "BOSS" as Role,
  push: vi.fn(),
  // A page that was dirty leaves with `replace`: it swaps the leave guard's own history entry (T-2395).
  replace: vi.fn(),
  useRequirement: vi.fn(),
  beforeUnload: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }) }));
vi.mock("@/lib/permissions", async () => {
  const { defaultPermission } = await import("@fa/shared");
  return { useCan: (m: PermissionModule, a: PermissionAction) => !mocks.blocked.includes(`${m}.${a}`) && defaultPermission(mocks.role, m, a) };
});
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", name: "Deepa", role: mocks.role }) }));
vi.mock("@/lib/before-unload", () => ({ useBeforeUnload: mocks.beforeUnload }));
vi.mock("./queries", () => ({ useRequirement: mocks.useRequirement }));
// The form has its own spec; here it is a stub that exposes the page's callbacks.
vi.mock("./requirement-wizard-form", () => ({
  RequirementWizardForm: (props: {
    requirement: Requirement | null;
    onCancel: () => void;
    onSaved: (saved: Requirement) => void;
    onBack?: (href: string) => void;
    onDirty?: (dirty: boolean) => void;
  }) => (
    <div>
      <p>Form for {props.requirement?.title ?? "a new requirement"}</p>
      <button type="button" onClick={() => props.onDirty?.(true)}>
        Type
      </button>
      <button type="button" onClick={props.onCancel}>
        Cancel
      </button>
      <button type="button" onClick={() => props.onBack?.("/requirements?open=r1")}>
        Back
      </button>
      <button type="button" onClick={() => props.onSaved({ id: "r9", title: "Saved" } as Requirement)}>
        Save
      </button>
    </div>
  ),
}));

const REQUIREMENT = { id: "r1", title: "Customer support executive" } as Requirement;
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

beforeEach(() => {
  mocks.blocked = [];
  installDomPolyfills();
  mocks.role = "BOSS";
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.beforeUnload.mockReset();
  mocks.useRequirement.mockReset();
  mocks.useRequirement.mockReturnValue({ data: REQUIREMENT, isPending: false, error: null, refetch: vi.fn() });
});
afterEach(cleanup);

describe("RequirementWizardPage access", () => {
  it.each(["RECRUITER", "TL", "ACCOUNTS"] as const)("shows No access to %s and no form", (role) => {
    mocks.role = role;
    render(<RequirementWizardPage id={null} />);
    expect(screen.getByRole("heading", { name: "No access" })).toBeTruthy();
    expect(screen.queryByText(/Form for/)).toBeNull();
  });

  it.each(["BOSS", "MANAGER"] as const)("gives %s the add form", (role) => {
    mocks.role = role;
    render(<RequirementWizardPage id={null} />);
    expect(screen.getByText("Form for a new requirement")).toBeTruthy();
  });
});

describe("RequirementWizardPage add", () => {
  it("goes to the list with the saved requirement open after save", async () => {
    const user = userEvent.setup();
    render(<RequirementWizardPage id={null} />);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.push).toHaveBeenCalledWith("/requirements?open=r9");
  });

  it("leaves at once on Cancel when nothing was typed", async () => {
    const user = userEvent.setup();
    render(<RequirementWizardPage id={null} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.push).toHaveBeenCalledWith("/requirements");
  });

  it("asks before Cancel or Back throw typed text away, and leaves only on Discard (T-2386b)", async () => {
    const user = userEvent.setup();
    render(<RequirementWizardPage id={null} />);
    await user.click(screen.getByRole("button", { name: "Type" }));
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(mocks.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/requirements");
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
  });

  it("guards the browser close only while something is typed", () => {
    render(<RequirementWizardPage id={null} />);
    expect(mocks.beforeUnload).toHaveBeenLastCalledWith(false);
  });

  it("saves without asking even when something was typed", async () => {
    const user = userEvent.setup();
    render(<RequirementWizardPage id={null} />);
    await user.click(screen.getByRole("button", { name: "Type" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/requirements?open=r9");
    expect(mocks.push).not.toHaveBeenCalled();
  });
});

describe("RequirementWizardPage edit", () => {
  it("loads the requirement and goes back to the list with it open on save and Cancel", async () => {
    const user = userEvent.setup();
    render(<RequirementWizardPage id={ID} />);
    expect(mocks.useRequirement).toHaveBeenCalledWith(ID);
    expect(screen.getByText("Form for Customer support executive")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.push).toHaveBeenLastCalledWith("/requirements?open=r1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.push).toHaveBeenLastCalledWith("/requirements?open=r9");
  });

  it("shows a skeleton while loading, not the form", () => {
    mocks.useRequirement.mockReturnValue({ data: undefined, isPending: true, error: null, refetch: vi.fn() });
    render(<RequirementWizardPage id={ID} />);
    expect(screen.queryByText(/Form for/)).toBeNull();
  });

  it("shows the not-found state without Try again for an id that is not a UUID, and asks the API nothing (T-2386c)", () => {
    render(<RequirementWizardPage id="not-a-uuid" />);
    expect(screen.getByRole("heading", { name: "Requirement not found" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to requirements" }).getAttribute("href")).toBe("/requirements");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText(/Validation failed/)).toBeNull();
    expect(mocks.useRequirement).not.toHaveBeenCalled();
  });

  it("shows the same not-found state for a requirement missing or out of scope (404)", () => {
    const error = new ApiError(404, ["Requirement not found."]);
    mocks.useRequirement.mockReturnValue({ data: undefined, isPending: false, error, refetch: vi.fn() });
    render(<RequirementWizardPage id={ID} />);
    expect(screen.getByRole("heading", { name: "Requirement not found" })).toBeTruthy();
    expect(screen.queryByText(/Form for/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("keeps the API's sentence and Try again for another failure", async () => {
    const refetch = vi.fn();
    const error = new ApiError(503, ["The server is busy. Try again."]);
    mocks.useRequirement.mockReturnValue({ data: undefined, isPending: false, error, refetch });
    const user = userEvent.setup();
    render(<RequirementWizardPage id={ID} />);
    expect(screen.getByText("The server is busy. Try again.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("shows No access for a 403 on the load", () => {
    const error = new ApiError(403, ["Forbidden"]);
    mocks.useRequirement.mockReturnValue({ data: undefined, isPending: false, error, refetch: vi.fn() });
    render(<RequirementWizardPage id={ID} />);
    expect(screen.getByText(/No access/)).toBeTruthy();
  });
});

describe("RequirementWizardPage with blocked actions (T-2136)", () => {
  it("shows No access on the add page when create is blocked", () => {
    mocks.role = "MANAGER";
    mocks.blocked = ["requirements.create"];
    render(<RequirementWizardPage id={null} />);
    expect(screen.getByText("No access")).toBeTruthy();
  });
});
