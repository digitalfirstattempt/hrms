// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DeploymentTransferForm } from "./deployment-transfer-form";
import type { Deployment } from "./queries";

const q = vi.hoisted(() => ({ useTransferDeployment: vi.fn(), useDeploymentClients: vi.fn(), useDeploymentAgreements: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
let transfer: Mutation;
const onDone = vi.fn();

const deployment = (over: Record<string, unknown> = {}) =>
  ({
    id: "dep-1",
    startsOn: "2026-02-01",
    client: { id: "c1", name: "Deepa Textiles", code: 7 },
    agreement: { id: "a1", title: "MSA 2026" },
    employee: { id: "e1", name: "Deepa" },
    ...over,
  }) as unknown as Deployment;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T19:00:00Z"));
  transfer = { mutate: vi.fn(), isPending: false, error: null };
  q.useTransferDeployment.mockReturnValue(transfer);
  q.useDeploymentClients.mockReturnValue({
    data: { items: [{ id: "c1", name: "Deepa Textiles", code: 7 }, { id: "c2", name: "Deepa Foods", code: 8 }] },
    error: null,
    isPending: false,
  });
  q.useDeploymentAgreements.mockReturnValue({ data: { items: [{ id: "a1", title: "MSA 2026" }, { id: "a2", title: "SOW 7" }] } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const setValue = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("DeploymentTransferForm", () => {
  it("starts on today in India, keeps the current client and contract, and floors the date a day after the start", () => {
    render(<DeploymentTransferForm deployment={deployment()} onDone={onDone} />);
    expect(screen.getByText("Transfer from Deepa Textiles")).toBeTruthy();
    const starts = screen.getByLabelText(/Starts on/) as HTMLInputElement;
    expect(starts.value).toBe("2026-06-16");
    expect(starts.min).toBe("2026-02-02");
    expect(screen.getByRole("combobox").textContent).toBe("MSA 2026");
    expect(screen.getByText("The current deployment ends the day before.")).toBeTruthy();
  });

  it("starts the day after a deployment that begins today or later", () => {
    render(<DeploymentTransferForm deployment={deployment({ startsOn: "2026-06-20", agreement: null })} onDone={onDone} />);
    expect((screen.getByLabelText(/Starts on/) as HTMLInputElement).value).toBe("2026-06-21");
    expect(screen.getByRole("combobox").textContent).toBe("No contract");
  });

  it("transfers to a new client and site with the reason, then toasts", async () => {
    const user = setup();
    render(<DeploymentTransferForm deployment={deployment()} onDone={onDone} />);
    await user.click(screen.getByRole("button", { name: /Deepa Foods/ }));
    // Changing the client clears the contract.
    expect(screen.getByRole("combobox").textContent).toBe("No contract");
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "SOW 7" }));
    setValue(/^Site/, "Mumbai hub");
    setValue("Branch", "North");
    setValue("Department", "Dispatch");
    setValue(/^Reason/, "Client request");
    await user.click(screen.getByRole("button", { name: "Transfer" }));
    const [args, opts] = transfer.mutate.mock.calls[0];
    expect(args).toEqual({
      id: "dep-1",
      body: { clientId: "c2", agreementId: "a2", site: "Mumbai hub", branch: "North", department: "Dispatch", startsOn: "2026-06-16", reason: "Client request" },
    });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Deepa transferred to Deepa Foods.");
    expect(onDone).toHaveBeenCalled();
  });

  it("sends a null contract when none is selected", async () => {
    const user = setup();
    render(<DeploymentTransferForm deployment={deployment({ agreement: null })} onDone={onDone} />);
    setValue(/^Site/, "Pune");
    setValue(/^Reason/, "Moved");
    await user.click(screen.getByRole("button", { name: "Transfer" }));
    expect(transfer.mutate.mock.calls[0][0].body).toMatchObject({ clientId: "c1", agreementId: null });
  });

  it("shows the API's refusal and the saving state, and Cancel closes", async () => {
    const user = setup();
    transfer.error = new ApiError(409, ["Deepa has no active deployment to transfer."]);
    transfer.isPending = true;
    render(<DeploymentTransferForm deployment={deployment()} onDone={onDone} />);
    expect(screen.getByText("Deepa has no active deployment to transfer.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });

  it("shows a failed client search", () => {
    q.useDeploymentClients.mockReturnValue({ data: undefined, error: new ApiError(500, ["Clients failed."]), isPending: false });
    render(<DeploymentTransferForm deployment={deployment()} onDone={onDone} />);
    expect(screen.getByText("Clients failed.")).toBeTruthy();
  });
});
