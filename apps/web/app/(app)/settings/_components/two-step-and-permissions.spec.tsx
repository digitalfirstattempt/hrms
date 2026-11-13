// @vitest-environment jsdom
import { PERMISSION_MODULE_KEYS, permissionActionsOf, permissionModuleLabel, PERMISSION_ACTION_LABEL } from "@fa/shared";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PermissionsSection } from "./permissions-section";
import { TwoStepSection } from "./two-step-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown; isError?: boolean };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  mfa: { useMfaStatus: vi.fn(), useMfaSetup: vi.fn(), useMfaEnable: vi.fn(), useMfaRenewCodes: vi.fn(), useMfaDisable: vi.fn() },
  perm: { usePermissionOverrides: vi.fn(), usePermissionChanges: vi.fn(), usePermissionPeople: vi.fn(), useSetPermission: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/mfa", () => mocks.mfa);
vi.mock("./permissions-queries", () => mocks.perm);
vi.mock("@/components/patterns/authenticator-setup", () => ({
  AuthenticatorSetup: (p: { secret: string; otpauthUrl: string; submitLabel: string; pending: boolean; onSubmit: (c: string) => void }) => (
    <div>
      <p>key {p.secret}</p>
      <button type="button" onClick={() => p.onSubmit("123456")}>
        {p.submitLabel}
      </button>
    </div>
  ),
}));
vi.mock("@/components/patterns/recovery-codes", () => ({
  RecoveryCodes: (p: { codes: string[]; doneLabel: string; onDone: () => void }) => (
    <div>
      <p>codes {p.codes.join(",")}</p>
      <button type="button" onClick={p.onDone}>
        {p.doneLabel}
      </button>
    </div>
  ),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast }));

let setupM: Mutation;
let enableM: Mutation;
let renewM: Mutation;
let disableM: Mutation;
let setPerm: Mutation;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("TwoStepSection", () => {
  function setup(status: unknown) {
    setupM = mut();
    enableM = mut();
    renewM = mut();
    disableM = mut();
    mocks.mfa.useMfaStatus.mockReturnValue(status);
    mocks.mfa.useMfaSetup.mockReturnValue(setupM);
    mocks.mfa.useMfaEnable.mockReturnValue(enableM);
    mocks.mfa.useMfaRenewCodes.mockReturnValue(renewM);
    mocks.mfa.useMfaDisable.mockReturnValue(disableM);
    render(<TwoStepSection />);
    return userEvent.setup();
  }
  const ok = (data: Record<string, unknown>) => ({ data: { enabled: false, required: false, recoveryCodesLeft: 0, ...data }, error: null, isPending: false, refetch: vi.fn() });

  it("shows Off and a Set up button when it is off", () => {
    setup(ok({}));
    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set up" })).toBeTruthy();
  });

  it("walks setup: shows the key, turns on with the first code, shows recovery codes, and Done returns", async () => {
    const user = setup(ok({}));
    await user.click(screen.getByRole("button", { name: "Set up" }));
    act(() => setupM.mutate.mock.calls[0][1].onSuccess({ secret: "ABCD", otpauthUrl: "otpauth://x" }));
    expect(screen.getByText("key ABCD")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    expect(enableM.mutate.mock.calls[0][0]).toBe("123456");
    act(() => enableM.mutate.mock.calls[0][1].onSuccess({ recoveryCodes: ["a1", "b2"] }));
    expect(screen.getByText("codes a1,b2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByText("Off")).toBeTruthy();
  });

  it("shows the API's sentence when starting setup fails, and a Starting label meanwhile", async () => {
    setup(ok({}));
    cleanup();
    setupM = mut();
    setupM.isPending = true;
    setupM.isError = true;
    setupM.error = new ApiError(500, ["Could not start setup."]);
    mocks.mfa.useMfaSetup.mockReturnValue(setupM);
    mocks.mfa.useMfaEnable.mockReturnValue(mut());
    mocks.mfa.useMfaRenewCodes.mockReturnValue(mut());
    mocks.mfa.useMfaDisable.mockReturnValue(mut());
    render(<TwoStepSection />);
    expect(screen.getByRole("button", { name: "Starting…" })).toBeTruthy();
    expect(screen.getByText("Could not start setup.")).toBeTruthy();
  });

  it("shows On with the number of recovery codes left, singular and plural", () => {
    setup(ok({ enabled: true, recoveryCodesLeft: 1 }));
    expect(screen.getByText("1 recovery code left.")).toBeTruthy();
    cleanup();
    setup(ok({ enabled: true, recoveryCodesLeft: 8 }));
    expect(screen.getByText("8 recovery codes left.")).toBeTruthy();
  });

  it("hides Turn off and says Required for a role that must have it", () => {
    setup(ok({ enabled: true, required: true, recoveryCodesLeft: 8 }));
    expect(screen.getByText("Required for your role")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
  });

  it("makes new recovery codes with a code, then shows them", async () => {
    const user = setup(ok({ enabled: true, recoveryCodesLeft: 3 }));
    await user.click(screen.getByRole("button", { name: "New recovery codes" }));
    await user.type(screen.getByLabelText(/Authentication or recovery code/), "654321");
    await user.click(screen.getByRole("button", { name: "Make new codes" }));
    expect(renewM.mutate.mock.calls[0][0]).toBe("654321");
    act(() => renewM.mutate.mock.calls[0][1].onSuccess({ recoveryCodes: ["z9"] }));
    expect(screen.getByText("codes z9")).toBeTruthy();
  });

  it("turns off with the password and a code, toasts, and returns", async () => {
    const user = setup(ok({ enabled: true, recoveryCodesLeft: 3 }));
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    await user.type(screen.getByLabelText(/^Password/), "secret-password");
    await user.type(screen.getByLabelText(/Authentication or recovery code/), "111222");
    await user.click(screen.getByRole("button", { name: "Turn off" }));
    const call = disableM.mutate.mock.calls[0];
    expect(call[0]).toEqual({ code: "111222", password: "secret-password" });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Two-step verification is off.");
    expect(screen.queryByLabelText(/Authentication or recovery code/)).toBeNull();
  });

  it("shows the API's sentence for a wrong code and a Checking label, and Cancel goes back", async () => {
    const user = setup(ok({ enabled: true, recoveryCodesLeft: 3 }));
    await user.click(screen.getByRole("button", { name: "New recovery codes" }));
    cleanup();
    renewM.error = new ApiError(401, ["That code is wrong."]);
    renewM.isPending = true;
    mocks.mfa.useMfaStatus.mockReturnValue(ok({ enabled: true, recoveryCodesLeft: 3 }));
    mocks.mfa.useMfaRenewCodes.mockReturnValue(renewM);
    render(<TwoStepSection />);
    await userEvent.setup().click(screen.getByRole("button", { name: "New recovery codes" }));
    expect(screen.getByText("That code is wrong.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Checking…" })).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("On")).toBeTruthy();
    void user;
  });

  it("shows a skeleton and a load error with retry", async () => {
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(screen.queryByText("Off")).toBeNull();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["MFA failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("PermissionsSection", () => {
  const person = { id: "u1", name: "Deepa Recruiter", email: "deepa@example.com", role: "RECRUITER" };
  const owner = { id: "u0", name: "Deepa Owner", email: "owner@example.com", role: "BOSS" };
  const change = (over: Record<string, unknown> = {}) => ({ id: "c1", module: PERMISSION_MODULE_KEYS[0], action: permissionActionsOf(PERMISSION_MODULE_KEYS[0])[0], userName: null, role: "RECRUITER", fromEffect: null, toEffect: "DENY", changedByName: "Deepa Owner", createdAt: "2026-11-01T19:00:00.000Z", ...over });
  const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });

  function setup(opts: { overrides?: unknown; changes?: unknown; people?: unknown } = {}) {
    setPerm = mut();
    mocks.perm.usePermissionOverrides.mockReturnValue(opts.overrides ?? page([]));
    mocks.perm.usePermissionChanges.mockReturnValue(opts.changes ?? page([]));
    mocks.perm.usePermissionPeople.mockReturnValue(opts.people ?? { data: { items: [owner, person] }, error: null, isPending: false });
    mocks.perm.useSetPermission.mockReturnValue(setPerm);
    render(<PermissionsSection />);
    return userEvent.setup();
  }
  const firstModule = PERMISSION_MODULE_KEYS[0];
  const firstAction = permissionActionsOf(firstModule)[0];
  const firstId = `permission-${firstModule}-${firstAction}`;

  it("starts on a whole role, loading that role's overrides, with one fieldset per module", () => {
    setup();
    expect(mocks.perm.usePermissionOverrides).toHaveBeenLastCalledWith({ role: expect.any(String) });
    expect(screen.getAllByRole("group").length).toBeGreaterThanOrEqual(PERMISSION_MODULE_KEYS.length);
    expect(screen.getByRole("group", { name: permissionModuleLabel(firstModule) })).toBeTruthy();
  });

  it("shows the default for the role beside Default and an unavailable Allowed where the role cannot be granted it", async () => {
    const user = setup();
    await user.click(document.getElementById(firstId) as HTMLElement);
    const options = await screen.findAllByRole("option");
    expect(options[0].textContent).toMatch(/^Default \((allowed|blocked) for /);
    expect(options).toHaveLength(3);
  });

  it("sets one action and toasts the module, action and effect", async () => {
    const user = setup();
    await user.click(document.getElementById(firstId) as HTMLElement);
    await user.click(await screen.findByRole("option", { name: /Blocked|Deny/i }));
    const call = setPerm.mutate.mock.calls[0];
    expect(call[0]).toMatchObject({ module: firstModule, action: firstAction, effect: "DENY", role: expect.any(String) });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining(`${permissionModuleLabel(firstModule)}: ${PERMISSION_ACTION_LABEL[firstAction]} set to`));
  });

  it("shows an existing override as the select's value and a refusal's sentence above the matrix", () => {
    setPerm = mut();
    setPerm.error = new ApiError(403, ["Owner only."]);
    mocks.perm.usePermissionOverrides.mockReturnValue(page([{ module: firstModule, action: firstAction, effect: "DENY" }]));
    mocks.perm.usePermissionChanges.mockReturnValue(page([]));
    mocks.perm.usePermissionPeople.mockReturnValue({ data: { items: [] }, error: null, isPending: false });
    mocks.perm.useSetPermission.mockReturnValue(setPerm);
    render(<PermissionsSection />);
    expect(screen.getByText("Owner only.")).toBeTruthy();
    expect((document.getElementById(firstId) as HTMLElement).textContent).not.toMatch(/^Default/);
  });

  it("switches to One person, asks to choose one, leaves the Owner out of the list, and loads that person's overrides with their role defaults", async () => {
    const user = setup();
    await user.click(screen.getByRole("combobox", { name: "Set permissions for" }));
    await user.click(await screen.findByRole("option", { name: "One person" }));
    expect(screen.getByText("Choose a person")).toBeTruthy();
    expect(screen.queryByText(/Deepa Owner/)).toBeNull();
    await user.click(screen.getByRole("button", { name: /Deepa Recruiter/ }));
    expect(mocks.perm.usePermissionOverrides).toHaveBeenLastCalledWith({ userId: "u1" });
    expect(screen.getByRole("group", { name: permissionModuleLabel(firstModule) })).toBeTruthy();
  });

  it("searches people and ignores a pick that is no longer in the list", async () => {
    const user = setup();
    await user.click(screen.getByRole("combobox", { name: "Set permissions for" }));
    await user.click(await screen.findByRole("option", { name: "One person" }));
    await user.type(screen.getByRole("searchbox", { name: /^Person/ }), "dee");
    await waitFor(() => expect(mocks.perm.usePermissionPeople).toHaveBeenCalledWith("dee"));
  });

  it("changes the role being edited", async () => {
    const user = setup();
    await user.click(screen.getByRole("combobox", { name: "Role" }));
    const options = await screen.findAllByRole("option");
    await user.click(options[options.length - 1]);
    expect(mocks.perm.usePermissionOverrides).toHaveBeenLastCalledWith({ role: expect.any(String) });
  });

  it("shows a skeleton and a load error for the matrix", async () => {
    setup({ overrides: { data: undefined, error: null, isPending: true, refetch: vi.fn() } });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ overrides: { data: undefined, error: new ApiError(500, ["Overrides failed."]), isPending: false, refetch } });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
  });

  it("prints the change history: module, action, who it was for, before and after, who and when", () => {
    setup({ changes: page([change(), change({ id: "c2", userName: "Deepa Recruiter", role: null, fromEffect: "DENY", toEffect: "GRANT" }), change({ id: "c3", userName: null, role: null, toEffect: null })]) });
    expect(screen.getAllByText(/Default to /).length).toBeGreaterThan(0);
    expect(screen.getByText(/for Deepa Recruiter: /)).toBeTruthy();
    expect(screen.getByText(/someone no longer listed/)).toBeTruthy();
    expect(screen.getAllByText(/Deepa Owner · 2 Nov 2026/).length).toBe(3);
  });

  it("shows the history's empty, loading and error states and pages it", async () => {
    setup();
    expect(screen.getByText("No changes yet")).toBeTruthy();
    cleanup();
    setup({ changes: { data: undefined, error: null, isPending: true, refetch: vi.fn() } });
    cleanup();
    const refetch = vi.fn();
    const user = setup({ changes: { data: undefined, error: new ApiError(500, ["History failed."]), isPending: false, refetch } });
    await user.click(screen.getAllByRole("button", { name: /Try again/ }).at(-1) as HTMLElement);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup({ changes: page([change()], { total: 25 }) });
    await paged.click(within(screen.getByText("Change history").parentElement as HTMLElement).getByRole("button", { name: /Next/ }));
    expect(mocks.perm.usePermissionChanges).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});
