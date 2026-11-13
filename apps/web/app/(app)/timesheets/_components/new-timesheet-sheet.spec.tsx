// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { NewTimesheetSheet } from "./new-timesheet-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useCreateTimesheet: vi.fn(), useTimesheetDeployments: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
const onOpenChange = vi.fn();
const onCreated = vi.fn();

const dep = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  employee: { name: "Deepa" },
  client: { name: "Deepa Textiles" },
  site: "Pune plant",
  startsOn: "2026-04-01",
  endsOn: null,
  ...over,
});
const deployments = (items: unknown[]) => q.useTimesheetDeployments.mockReturnValue({ data: { items }, error: null, isPending: false });
const show = (open = true) => render(<NewTimesheetSheet open={open} month="2026-11" onOpenChange={onOpenChange} onCreated={onCreated} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = { mutate: vi.fn(), isPending: false, error: null };
  q.useCreateTimesheet.mockReturnValue(create);
  deployments([dep(), dep({ id: "d2", employee: { name: "Deepa Rao" }, site: "Goa", endsOn: "2026-12-31" })]);
});
afterEach(cleanup);

describe("NewTimesheetSheet", () => {
  it("renders nothing while closed", () => {
    show(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists deployments with client, site and dates, and needs one chosen before it can start", () => {
    show();
    expect(screen.getByText("Deepa Textiles · Pune plant · from 1 Apr 2026")).toBeTruthy();
    expect(screen.getByText("Deepa Textiles · Goa · from 1 Apr 2026 to 31 Dec 2026")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start timesheet" })).toHaveProperty("disabled", true);
    expect((screen.getByLabelText(/^Month/) as HTMLInputElement).value).toBe("2026-11");
  });

  it("starts the chosen deployment's month, toasts, opens it and closes", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Deepa Rao/ }));
    await user.click(screen.getByRole("button", { name: "Start timesheet" }));
    const [body, opts] = create.mutate.mock.calls[0];
    expect(body).toEqual({ deploymentId: "d2", month: "2026-11" });
    opts.onSuccess({ id: "t5" });
    expect(toast.success).toHaveBeenCalledWith("Timesheet for Deepa Rao, November 2026 started.");
    expect(onCreated).toHaveBeenCalledWith("t5");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("uses a different month when the person changes it", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Pune plant/ }));
    fireEvent.change(screen.getByLabelText(/^Month/), { target: { value: "2026-10" } });
    await user.click(screen.getByRole("button", { name: "Start timesheet" }));
    expect(create.mutate.mock.calls[0][0]).toEqual({ deploymentId: "d1", month: "2026-10" });
  });

  it("will not start with the month cleared", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Pune plant/ }));
    fireEvent.change(screen.getByLabelText(/^Month/), { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Start timesheet" })).toHaveProperty("disabled", true);
    fireEvent.submit(screen.getByRole("button", { name: "Start timesheet" }).closest("form") as HTMLFormElement);
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("does nothing on submit with no deployment chosen", () => {
    show();
    fireEvent.submit(screen.getByRole("button", { name: "Start timesheet" }).closest("form") as HTMLFormElement);
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's 409 when the timesheet exists already, and a pending label", () => {
    create.error = new ApiError(409, ["A timesheet for this month already exists."]);
    create.isPending = true;
    show();
    expect(screen.getByText("A timesheet for this month already exists.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Starting…" })).toHaveProperty("disabled", true);
  });

  it("searches deployments after the typing settles", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByRole("searchbox"), "Goa");
    await waitFor(() => expect(q.useTimesheetDeployments).toHaveBeenLastCalledWith("Goa"));
  });

  it("closes from Cancel", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("has no options to pick when the deployments are missing", () => {
    q.useTimesheetDeployments.mockReturnValue({ data: undefined, error: null, isPending: true });
    show();
    expect(screen.queryByRole("list", { name: "Deployment matches" })).toBeNull();
  });
});
