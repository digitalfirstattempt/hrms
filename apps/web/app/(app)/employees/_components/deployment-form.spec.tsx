// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DeploymentForm } from "./deployment-form";
import type { Deployment } from "./queries";

const q = vi.hoisted(() => ({
  useCreateDeployment: vi.fn(),
  useUpdateDeployment: vi.fn(),
  useDeploymentClients: vi.fn(),
  useDeploymentAgreements: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
let create: Mutation;
let update: Mutation;
const onDone = vi.fn();

const clients = (over: Record<string, unknown> = {}) => ({
  data: { items: [{ id: "c1", name: "Deepa Textiles", code: 7 }, { id: "c2", name: "Deepa Foods", code: 8 }] },
  error: null,
  isPending: false,
  ...over,
});
const agreements = { data: { items: [{ id: "a1", title: "MSA 2026" }] } };

const existing = {
  id: "dep-1",
  client: { id: "c1", name: "Deepa Textiles", code: 7 },
  agreement: { id: "a1", title: "MSA 2026" },
  site: "Pune plant",
  branch: "West",
  department: "Packing",
  startsOn: "2026-02-01",
  endsOn: "2026-12-31",
  note: "Night shift",
} as unknown as Deployment;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T19:00:00Z"));
  create = { mutate: vi.fn(), isPending: false, error: null };
  update = { mutate: vi.fn(), isPending: false, error: null };
  q.useCreateDeployment.mockReturnValue(create);
  q.useUpdateDeployment.mockReturnValue(update);
  q.useDeploymentClients.mockReturnValue(clients());
  q.useDeploymentAgreements.mockReturnValue(agreements);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const setValue = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("DeploymentForm (deploy)", () => {
  it("starts empty with today in India and Deploy off until a client is chosen", () => {
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" onDone={onDone} />);
    expect((screen.getByLabelText(/Starts on/) as HTMLInputElement).value).toBe("2026-06-16");
    expect((screen.getByRole("button", { name: "Deploy" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Choose a client first.")).toBeTruthy();
    expect(screen.getByRole("combobox").hasAttribute("disabled")).toBe(true);
  });

  it("deploys to the chosen client with a contract, trims nothing and toasts", async () => {
    const user = setup();
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" onDone={onDone} />);
    await user.click(screen.getByRole("button", { name: /Deepa Textiles/ }));
    expect(q.useDeploymentAgreements).toHaveBeenLastCalledWith("c1");
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "MSA 2026" }));
    setValue(/^Site/, "Pune plant");
    setValue("Branch", "West");
    setValue("Department", "Packing");
    setValue("Ends on", "2026-12-31");
    setValue("Note", "Night shift");
    await user.click(screen.getByRole("button", { name: "Deploy" }));
    const [body, opts] = create.mutate.mock.calls[0];
    expect(body).toEqual({
      userId: "emp-1",
      clientId: "c1",
      agreementId: "a1",
      site: "Pune plant",
      branch: "West",
      department: "Packing",
      startsOn: "2026-06-16",
      endsOn: "2026-12-31",
      note: "Night shift",
    });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Deepa deployed to Deepa Textiles.");
    expect(onDone).toHaveBeenCalled();
  });

  it("sends null for no contract and an open end date, and resets the contract when the client changes", async () => {
    const user = setup();
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" onDone={onDone} />);
    await user.click(screen.getByRole("button", { name: /Deepa Textiles/ }));
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "MSA 2026" }));
    await user.click(screen.getByRole("button", { name: /Deepa Foods/ }));
    expect(screen.getByRole("combobox").textContent).toBe("No contract");
    setValue(/^Site/, "Mumbai");
    await user.click(screen.getByRole("button", { name: "Deploy" }));
    const body = create.mutate.mock.calls[0][0];
    expect(body).toMatchObject({ clientId: "c2", agreementId: null, endsOn: null });
  });

  it("limits the end date to the start date and sends nothing without a client", () => {
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" onDone={onDone} />);
    setValue(/Starts on/, "2026-07-01");
    expect((screen.getByLabelText("Ends on") as HTMLInputElement).min).toBe("2026-07-01");
    fireEvent.submit(screen.getByLabelText(/^Site/).closest("form") as HTMLFormElement);
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("shows a 409 for an employee who already has an active deployment", () => {
    create.error = new ApiError(409, ["Deepa already has an active deployment."]);
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" onDone={onDone} />);
    expect(screen.getByText("Deepa already has an active deployment.")).toBeTruthy();
  });

  it("shows the client search failing, and an empty match", () => {
    q.useDeploymentClients.mockReturnValue(clients({ data: undefined, error: new ApiError(500, ["Clients failed to load."]) }));
    const { unmount } = render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" onDone={onDone} />);
    expect(screen.getByText("Clients failed to load.")).toBeTruthy();
    unmount();
    q.useDeploymentClients.mockReturnValue(clients({ data: { items: [] } }));
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" onDone={onDone} />);
    expect(screen.getByText("No client matches.")).toBeTruthy();
  });

  it("shows Saving… while deploying and Cancel closes", async () => {
    const user = setup();
    create.isPending = true;
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" onDone={onDone} />);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});

describe("DeploymentForm (edit)", () => {
  it("shows the fixed client, the saved values and sends an update", async () => {
    const user = setup();
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" deployment={existing} onDone={onDone} />);
    expect(screen.queryByLabelText(/^Client/)).toBeNull();
    expect(screen.getByText("Deepa Textiles")).toBeTruthy();
    expect((screen.getByLabelText(/^Site/) as HTMLInputElement).value).toBe("Pune plant");
    expect((screen.getByLabelText("Ends on") as HTMLInputElement).value).toBe("2026-12-31");
    setValue(/^Site/, "Nashik plant");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const [args, opts] = update.mutate.mock.calls[0];
    expect(args).toEqual({
      id: "dep-1",
      body: { agreementId: "a1", site: "Nashik plant", branch: "West", department: "Packing", startsOn: "2026-02-01", endsOn: "2026-12-31", note: "Night shift" },
    });
    expect(create.mutate).not.toHaveBeenCalled();
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Deployment updated.");
    expect(onDone).toHaveBeenCalled();
  });

  it("starts blank for a deployment with no contract, branch, note or end date", async () => {
    const user = setup();
    const bare = { ...existing, agreement: null, branch: null, department: null, endsOn: null, note: null } as unknown as Deployment;
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" deployment={bare} onDone={onDone} />);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(update.mutate.mock.calls[0][0].body).toMatchObject({ agreementId: null, branch: "", department: "", endsOn: null, note: "" });
  });

  it("shows the update's error and its saving state", () => {
    update.error = new ApiError(422, ["The deployment is already ended."]);
    update.isPending = true;
    render(<DeploymentForm employeeId="emp-1" employeeName="Deepa" deployment={existing} onDone={onDone} />);
    expect(screen.getByText("The deployment is already ended.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
  });
});
