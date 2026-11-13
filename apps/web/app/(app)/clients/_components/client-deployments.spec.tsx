// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientDeployments } from "./client-deployments";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useClientDeployments: vi.fn(), useBulkExit: vi.fn(), useConfirmJoining: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./client-deployment-queries", () => ({ useClientDeployments: q.useClientDeployments, useBulkExit: q.useBulkExit }));
vi.mock("../../employees/_components/queries", () => ({ useConfirmJoining: q.useConfirmJoining }));
vi.mock("../../employees/_components/deployment-details", () => ({ DeploymentDetails: (p: { maySeeSettlement: boolean }) => <p>details settlement {String(p.maySeeSettlement)}</p> }));
vi.mock("../../employees/_components/deployment-exit-form", () => ({
  DeploymentExitForm: (p: { onDone: () => void }) => (
    <div>
      exit form
      <button type="button" onClick={p.onDone}>close exit</button>
    </div>
  ),
}));
vi.mock("../../employees/_components/deployment-transfer-form", () => ({
  DeploymentTransferForm: (p: { onDone: () => void }) => (
    <div>
      transfer form
      <button type="button" onClick={p.onDone}>close transfer</button>
    </div>
  ),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-11-13" }));

let bulk: Mutation;
let confirm: Mutation;

const row = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  status: "ACTIVE",
  employee: { id: "e1", name: "Deepa One" },
  site: "Pune plant",
  branch: "West",
  department: "Ops",
  agreement: { title: "MSA 2026" },
  startsOn: "2026-05-01",
  endsOn: null,
  joiningConfirmedOn: null,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, isPending: false, error: null });
const show = (canWrite = true, maySeeSettlement = false) => render(<ClientDeployments clientId="c1" canWrite={canWrite} maySeeSettlement={maySeeSettlement} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  bulk = { mutate: vi.fn(), isPending: false, error: null };
  confirm = { mutate: vi.fn(), isPending: false, error: null };
  q.useBulkExit.mockReturnValue(bulk);
  q.useConfirmJoining.mockReturnValue(confirm);
  q.useClientDeployments.mockReturnValue(page([row()]));
});
afterEach(cleanup);

describe("ClientDeployments reading", () => {
  it("asks for Active deployments of the client first and prints the row", () => {
    show(false);
    expect(q.useClientDeployments).toHaveBeenCalledWith("c1", "ACTIVE", 1, 10);
    expect(screen.getByText("Deepa One")).toBeTruthy();
    expect(screen.getByText("Pune plant · West · Ops")).toBeTruthy();
    expect(screen.getByText("MSA 2026 · 1 May 2026 to open")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Transfer|Exit|Confirm joining/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("prints end date, confirmed joining and a row without an agreement or site", () => {
    q.useClientDeployments.mockReturnValue(page([row({ status: "ENDED", endsOn: "2026-10-31", joiningConfirmedOn: "2026-05-05", agreement: null, site: null, branch: null, department: null })]));
    show();
    expect(screen.getByText("1 May 2026 to 31 Oct 2026")).toBeTruthy();
    expect(screen.getByText("Joining confirmed 5 May 2026")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Transfer|Exit|Confirm joining/ })).toBeNull();
  });

  it("filters by status and resets to page 1; All statuses drops the filter", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("combobox", { name: "Filter deployments by status" }));
    await user.click(screen.getByRole("option", { name: "All statuses" }));
    expect(q.useClientDeployments).toHaveBeenLastCalledWith("c1", undefined, 1, 10);
    await user.click(screen.getByRole("combobox", { name: "Filter deployments by status" }));
    await user.click(screen.getByRole("option", { name: "Ended" }));
    expect(q.useClientDeployments).toHaveBeenLastCalledWith("c1", "ENDED", 1, 10);
  });

  it("has empty text that names the filter, a loading state, an error and paging", async () => {
    const user = userEvent.setup();
    q.useClientDeployments.mockReturnValue(page([]));
    const active = show();
    expect(screen.getByText("No deployments that are active.")).toBeTruthy();
    active.unmount();
    q.useClientDeployments.mockReturnValue({ data: undefined, isPending: true, error: null });
    const loading = show();
    expect(screen.queryByText(/No deployments/)).toBeNull();
    loading.unmount();
    q.useClientDeployments.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Deployments failed."]) });
    const failed = show();
    expect(screen.getByText(/Deployments failed\./)).toBeTruthy();
    failed.unmount();
    q.useClientDeployments.mockReturnValue(page([row()], { total: 25 }));
    show();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useClientDeployments).toHaveBeenLastCalledWith("c1", "ACTIVE", 2, 10);
  });

  it("shows details with the settlement flag the caller was given", async () => {
    const user = userEvent.setup();
    show(false, true);
    await user.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("details settlement true")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hide details" }));
    expect(screen.queryByText(/details settlement/)).toBeNull();
  });

  it("the empty-state sentence says nothing about a status when all are shown", async () => {
    const user = userEvent.setup();
    q.useClientDeployments.mockReturnValue(page([]));
    show();
    await user.click(screen.getByRole("combobox", { name: "Filter deployments by status" }));
    await user.click(screen.getByRole("option", { name: "All statuses" }));
    expect(screen.getByText("No deployments.")).toBeTruthy();
  });
});

describe("ClientDeployments row actions", () => {
  it("confirms joining with toasts for success and the API error", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Confirm joining" }));
    expect(confirm.mutate).toHaveBeenCalledWith("d1", expect.any(Object));
    const opts = confirm.mutate.mock.calls[0]![1] as { onSuccess: () => void; onError: (e: unknown) => void };
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Joining of Deepa One confirmed.");
    opts.onError(new ApiError(409, ["Already confirmed."]));
    expect(toast.error).toHaveBeenCalledWith("Already confirmed.");
  });

  it("an on-hold row can exit but not transfer or confirm; a confirmed one has no Confirm joining", () => {
    q.useClientDeployments.mockReturnValue(page([row({ status: "ON_HOLD" }), row({ id: "d2", joiningConfirmedOn: "2026-05-05", employee: { id: "e2", name: "Deepa Two" } })]));
    show();
    expect(screen.getAllByRole("button", { name: "Exit" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Transfer" })).toHaveLength(1);
    expect(screen.queryAllByRole("button", { name: "Confirm joining" })).toHaveLength(0);
  });

  it("opens the transfer and exit forms in place of the row and returns on Done", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Transfer" }));
    expect(screen.getByText("transfer form")).toBeTruthy();
    expect(screen.queryByText("Deepa One")).toBeNull();
    await user.click(screen.getByRole("button", { name: "close transfer" }));
    await user.click(screen.getByRole("button", { name: "Exit" }));
    expect(screen.getByText("exit form")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close exit" }));
    expect(screen.getByText("Deepa One")).toBeTruthy();
  });

  it("disables Confirm joining while one is running", () => {
    confirm.isPending = true;
    show();
    expect(screen.getByRole("button", { name: "Confirm joining" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("ClientDeployments bulk exit", () => {
  const two = () => page([row(), row({ id: "d2", employee: { id: "e2", name: "Deepa Two" }, startsOn: "2026-06-01" }), row({ id: "d3", status: "ENDED", employee: { id: "e3", name: "Deepa Three" } })]);

  it("ticking rows shows the count, select-all ticks only live rows and Clear empties the selection", async () => {
    const user = userEvent.setup();
    q.useClientDeployments.mockReturnValue(two());
    show();
    expect(screen.queryByRole("checkbox", { name: "Select Deepa Three" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    expect(screen.getByText("1 selected")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Select all live deployments on this page" }) as HTMLInputElement).indeterminate).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Select all live deployments on this page" }));
    expect(screen.getByText("2 selected")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Select all live deployments on this page" }));
    expect(screen.queryByText(/selected/)).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    expect(screen.queryByText(/selected/)).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa Two" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it("stops ticking at fifty and says so", async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 51 }, (_, i) => row({ id: `d${i}`, employee: { id: `e${i}`, name: `Deepa ${i}` } }));
    q.useClientDeployments.mockReturnValue(page(rows, { pageSize: 100 }));
    show();
    await user.click(screen.getByRole("checkbox", { name: "Select all live deployments on this page" }));
    expect(screen.getByText("50 selected")).toBeTruthy();
    expect(screen.getByText("At most 50 at a time.")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa 50" }));
    expect(screen.getByText("50 selected")).toBeTruthy();
  });

  it("sends the ticked ids with the day, notice and reason, then lists who could not exit and keeps them ticked", async () => {
    const user = userEvent.setup();
    q.useClientDeployments.mockReturnValue(two());
    show();
    await user.click(screen.getByRole("checkbox", { name: "Select all live deployments on this page" }));
    await user.click(screen.getByRole("button", { name: "Exit selected" }));
    expect(screen.getByText("Exit 2 people")).toBeTruthy();
    expect((screen.getByLabelText(/^Last working day/) as HTMLInputElement).value).toBe("2026-11-13");
    expect(screen.getByLabelText(/^Last working day/).getAttribute("min")).toBe("2026-06-01");
    fireEvent.change(screen.getByLabelText(/^Last working day/), { target: { value: "2026-11-10" } });
    fireEvent.change(screen.getByLabelText("Notice given on"), { target: { value: "2026-10-10" } });
    await user.type(screen.getByLabelText(/^Reason/), "Site closed");
    await user.click(screen.getByRole("button", { name: "Record 2 exits" }));
    expect(bulk.mutate).toHaveBeenCalledWith({ deploymentIds: ["d1", "d2"], lastWorkingDay: "2026-11-10", reason: "Site closed", noticeGivenOn: "2026-10-10" }, expect.any(Object));
    const onSuccess = (bulk.mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void }).onSuccess;
    onSuccess({ exited: 1, results: [{ deploymentId: "d1", ok: true }, { deploymentId: "d2", ok: false, error: "Has an open timesheet." }, { deploymentId: "gone", ok: false, error: "Unknown." }] });
    expect(toast.success).toHaveBeenCalledWith("1 person exited.");
    expect(await screen.findByText("1 exited, 2 not exited.")).toBeTruthy();
    expect(screen.getByText("Deepa Two: Has an open timesheet.")).toBeTruthy();
    expect(screen.getByText("Someone: Unknown.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByText("1 selected")).toBeTruthy();
  });

  it("omits the notice date when empty and reports a clean result without a toast for zero exits", async () => {
    const user = userEvent.setup();
    q.useClientDeployments.mockReturnValue(two());
    show();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    await user.click(screen.getByRole("button", { name: "Exit selected" }));
    expect(screen.getByText("Exit 1 person")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Reason/), "Closed");
    await user.click(screen.getByRole("button", { name: "Record 1 exit" }));
    expect(bulk.mutate.mock.calls[0]![0]).not.toHaveProperty("noticeGivenOn");
    (bulk.mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void }).onSuccess({ exited: 0, results: [{ deploymentId: "d1", ok: false, error: "Nope." }] });
    expect(toast.success).not.toHaveBeenCalled();
    expect(await screen.findByText("0 exited, 1 not exited.")).toBeTruthy();
  });

  it("a fully successful bulk exit clears the selection", async () => {
    const user = userEvent.setup();
    q.useClientDeployments.mockReturnValue(two());
    show();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    await user.click(screen.getByRole("button", { name: "Exit selected" }));
    await user.type(screen.getByLabelText(/^Reason/), "Closed");
    await user.click(screen.getByRole("button", { name: "Record 1 exit" }));
    (bulk.mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void }).onSuccess({ exited: 1, results: [{ deploymentId: "d1", ok: true }] });
    const status = await screen.findByRole("status");
    expect(within(status).getByText("1 exited.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it("shows the API error and the saving state; Cancel keeps the selection", async () => {
    const user = userEvent.setup();
    bulk.error = new ApiError(400, ["Choose at most 50 people."]);
    bulk.isPending = true;
    q.useClientDeployments.mockReturnValue(two());
    show();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    await user.click(screen.getByRole("button", { name: "Exit selected" }));
    expect(screen.getByText("Choose at most 50 people.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    bulk.isPending = false;
    cleanup();
  });

  it("Cancel closes the form and leaves the rows ticked", async () => {
    const user = userEvent.setup();
    q.useClientDeployments.mockReturnValue(two());
    show();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    await user.click(screen.getByRole("button", { name: "Exit selected" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("1 selected")).toBeTruthy();
  });
});
