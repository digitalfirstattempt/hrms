// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeDeployments } from "./employee-deployments";

const q = vi.hoisted(() => ({ useEmployeeDeployments: vi.fn(), useUpdateDeployment: vi.fn(), useConfirmJoining: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
// The lifecycle forms have their own specs: stand-ins that report what they were given and can finish.
vi.mock("./deployment-form", () => ({
  DeploymentForm: ({ deployment, onDone }: { deployment?: { id: string }; onDone: () => void }) => (
    <div>
      <p>{deployment ? `Edit form ${deployment.id}` : "Deploy form"}</p>
      <button type="button" onClick={onDone}>
        Finish form
      </button>
    </div>
  ),
}));
vi.mock("./deployment-transfer-form", () => ({
  DeploymentTransferForm: ({ onDone }: { onDone: () => void }) => (
    <div>
      <p>Transfer form</p>
      <button type="button" onClick={onDone}>
        Finish transfer
      </button>
    </div>
  ),
}));
vi.mock("./deployment-exit-form", () => ({
  DeploymentExitForm: ({ onDone }: { onDone: () => void }) => (
    <div>
      <p>Exit form</p>
      <button type="button" onClick={onDone}>
        Finish exit
      </button>
    </div>
  ),
}));
vi.mock("./deployment-details", () => ({
  DeploymentDetails: ({ deployment, maySeeSettlement }: { deployment: { id: string }; maySeeSettlement: boolean }) => <p>{`Details of ${deployment.id}, settlement ${maySeeSettlement}`}</p>,
}));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
let update: Mutation;
let confirm: Mutation;

const row = (over: Record<string, unknown> = {}) => ({
  id: "dep-1",
  status: "ACTIVE",
  client: { id: "c1", name: "Deepa Textiles", code: 7 },
  agreement: { id: "a1", title: "MSA 2026" },
  site: "Pune plant",
  branch: "West",
  department: "Packing",
  startsOn: "2026-02-01",
  endsOn: null,
  joiningConfirmedOn: null,
  note: null,
  ...over,
});
const result = (items: unknown[], over: Record<string, unknown> = {}) => ({
  data: { items, page: 1, pageSize: 10, total: items.length, ...over },
  error: null,
  isPending: false,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  update = { mutate: vi.fn(), isPending: false };
  confirm = { mutate: vi.fn(), isPending: false };
  q.useUpdateDeployment.mockReturnValue(update);
  q.useConfirmJoining.mockReturnValue(confirm);
  q.useEmployeeDeployments.mockReturnValue(result([row()]));
});
afterEach(cleanup);

const show = (props: { mayWrite?: boolean; maySeeSettlement?: boolean } = {}) =>
  render(<EmployeeDeployments employeeId="emp-1" employeeName="Deepa" mayWrite={props.mayWrite ?? true} maySeeSettlement={props.maySeeSettlement ?? false} />);

describe("EmployeeDeployments list", () => {
  it("shows client, code, status, place, contract, dates and open end", () => {
    show();
    expect(screen.getByText("Deepa Textiles")).toBeTruthy();
    expect(screen.getByText("CLI-0007")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("Pune plant · West · Packing")).toBeTruthy();
    expect(screen.getByText("MSA 2026 · 1 Feb 2026 to open")).toBeTruthy();
  });

  it("shows the end date, the joining confirmation and the note", () => {
    q.useEmployeeDeployments.mockReturnValue(
      result([row({ agreement: null, endsOn: "2026-12-31", joiningConfirmedOn: "2026-02-03", note: "Night shift", branch: null, department: null, status: "ON_HOLD" })]),
    );
    show();
    expect(screen.getByText("1 Feb 2026 to 31 Dec 2026")).toBeTruthy();
    expect(screen.getByText("Joining confirmed 3 Feb 2026")).toBeTruthy();
    expect(screen.getByText("Night shift")).toBeTruthy();
    expect(screen.getByText("On hold")).toBeTruthy();
    expect(screen.getByText("Pune plant")).toBeTruthy();
  });

  it("shows loading, the load error and the empty wording per role", () => {
    q.useEmployeeDeployments.mockReturnValue({ data: undefined, error: null, isPending: true });
    const first = show();
    expect(screen.queryByText("Deepa Textiles")).toBeNull();
    first.unmount();
    q.useEmployeeDeployments.mockReturnValue({ data: undefined, error: new ApiError(500, ["Deployments failed."]), isPending: false });
    const second = show();
    expect(screen.getByText("Deployments failed.")).toBeTruthy();
    second.unmount();
    q.useEmployeeDeployments.mockReturnValue(result([]));
    const third = show();
    expect(screen.getByText("Not deployed yet. Deploy this person to a client.")).toBeTruthy();
    third.unmount();
    show({ mayWrite: false });
    expect(screen.getByText("No deployments.")).toBeTruthy();
  });

  it("pages through more than ten deployments", async () => {
    const user = userEvent.setup();
    q.useEmployeeDeployments.mockReturnValue(result([row()], { total: 23 }));
    show();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useEmployeeDeployments).toHaveBeenLastCalledWith("emp-1", 2, 10);
  });

  it("gives a read-only viewer no write buttons but keeps Details", () => {
    show({ mayWrite: false });
    for (const name of ["Deploy", "Edit", "Put on hold", "Confirm joining", "Transfer", "Exit"]) {
      expect(screen.queryByRole("button", { name: new RegExp(`^${name}`) })).toBeNull();
    }
    expect(screen.getByRole("button", { name: "Details" })).toBeTruthy();
  });

  it("gives an ended deployment only Details", () => {
    q.useEmployeeDeployments.mockReturnValue(result([row({ status: "ENDED", endsOn: "2026-05-31" })]));
    show();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Exit" })).toBeNull();
    expect(screen.getByRole("button", { name: "Details" })).toBeTruthy();
  });
});

describe("EmployeeDeployments actions", () => {
  it("opens and closes the Deploy form", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Deploy/ }));
    expect(screen.getByText("Deploy form")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Deploy$/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Finish form" }));
    expect(screen.queryByText("Deploy form")).toBeNull();
    expect(screen.getByRole("button", { name: /Deploy/ })).toBeTruthy();
  });

  it("edits a row in place and returns to the row", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByText("Edit form dep-1")).toBeTruthy();
    expect(screen.queryByText("Deepa Textiles")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Finish form" }));
    expect(screen.getByText("Deepa Textiles")).toBeTruthy();
  });

  it("puts an active deployment on hold and toasts", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Put on hold" }));
    const [args, opts] = update.mutate.mock.calls[0];
    expect(args).toEqual({ id: "dep-1", body: { status: "ON_HOLD" } });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Deployment at Deepa Textiles is now on hold.");
    opts.onError(new ApiError(409, ["Cannot change."]));
    expect(toast.error).toHaveBeenCalledWith("Cannot change.");
  });

  it("resumes a deployment on hold and offers neither Transfer nor Confirm joining", async () => {
    const user = userEvent.setup();
    q.useEmployeeDeployments.mockReturnValue(result([row({ status: "ON_HOLD" })]));
    show();
    expect(screen.queryByRole("button", { name: "Transfer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirm joining" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(update.mutate.mock.calls[0][0]).toEqual({ id: "dep-1", body: { status: "ACTIVE" } });
    act(() => update.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Deployment at Deepa Textiles is now active.");
  });

  it("disables Put on hold while an update runs", () => {
    update.isPending = true;
    show();
    expect((screen.getByRole("button", { name: "Put on hold" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("confirms joining for an active deployment not yet confirmed", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Confirm joining" }));
    const [id, opts] = confirm.mutate.mock.calls[0];
    expect(id).toBe("dep-1");
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Joining at Deepa Textiles confirmed.");
    opts.onError(new ApiError(400, ["Too early."]));
    expect(toast.error).toHaveBeenCalledWith("Too early.");
  });

  it("hides Confirm joining once confirmed and disables it while confirming", () => {
    q.useEmployeeDeployments.mockReturnValue(result([row({ joiningConfirmedOn: "2026-02-03" })]));
    const { unmount } = show();
    expect(screen.queryByRole("button", { name: "Confirm joining" })).toBeNull();
    unmount();
    q.useEmployeeDeployments.mockReturnValue(result([row()]));
    confirm.isPending = true;
    show();
    expect((screen.getByRole("button", { name: "Confirm joining" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens the transfer form and the exit form in place of the row", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Transfer" }));
    expect(screen.getByText("Transfer form")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Finish transfer" }));
    expect(screen.getByText("Deepa Textiles")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Exit" }));
    expect(screen.getByText("Exit form")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Finish exit" }));
    expect(screen.queryByText("Exit form")).toBeNull();
  });

  it("toggles the details and passes the settlement permission", async () => {
    const user = userEvent.setup();
    show({ maySeeSettlement: true });
    const toggle = screen.getByRole("button", { name: "Details" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(screen.getByText("Details of dep-1, settlement true")).toBeTruthy();
    const hide = screen.getByRole("button", { name: "Hide details" });
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    await user.click(hide);
    expect(screen.queryByText(/Details of dep-1/)).toBeNull();
  });

  it("opens details for one row at a time", async () => {
    const user = userEvent.setup();
    q.useEmployeeDeployments.mockReturnValue(result([row(), row({ id: "dep-2", client: { id: "c2", name: "Deepa Foods", code: 8 }, status: "ENDED" })]));
    show();
    const items = screen.getAllByRole("listitem");
    await user.click(within(items[0]).getByRole("button", { name: "Details" }));
    await user.click(within(items[1]).getByRole("button", { name: "Details" }));
    expect(screen.queryByText(/Details of dep-1/)).toBeNull();
    expect(screen.getByText(/Details of dep-2/)).toBeTruthy();
  });
});
