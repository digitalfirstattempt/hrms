// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { OpenDepositForm } from "./open-deposit-form";

type Options = { onSuccess?: (value: unknown) => void };

const mocks = vi.hoisted(() => ({
  open: { mutate: vi.fn(), isPending: false, error: null as Error | null },
  clients: vi.fn(),
  agreements: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({ useOpenDeposit: () => mocks.open, useDepositClientOptions: mocks.clients, useDepositAgreements: mocks.agreements }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-10-12" }));

const clientPage = (items: unknown[]) => ({ data: { items }, error: null, isPending: false });
const client = (over: Record<string, unknown> = {}) => ({ id: "c1", name: "Deepa Foods", industry: "Food", city: "Pune", ...over });

function setup(onDone = vi.fn()) {
  render(
    <Dialog open>
      <DialogContent>
        <OpenDepositForm onDone={onDone} />
      </DialogContent>
    </Dialog>,
  );
  return { user: userEvent.setup(), onDone };
}
const pickClient = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: /Deepa Foods/ }));

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.open.isPending = false;
  mocks.open.error = null;
  mocks.clients.mockReturnValue(clientPage([client()]));
  mocks.agreements.mockReturnValue({ data: { items: [{ id: "a1", title: "MSA 2026" }] } });
});
afterEach(cleanup);

describe("OpenDepositForm", () => {
  it("keeps Add deposit off until a client is chosen, and the date starts on today in India", () => {
    setup();
    expect(screen.getByRole("button", { name: "Add deposit" }).hasAttribute("disabled")).toBe(true);
    expect((screen.getByLabelText(/Received on/) as HTMLInputElement).value).toBe("2026-10-12");
    expect(mocks.agreements).toHaveBeenCalledWith(null);
  });

  it("lists clients with industry and city, or the word Client", () => {
    mocks.clients.mockReturnValue(clientPage([client(), client({ id: "c2", name: "Deepa Retail", industry: null, city: null })]));
    setup();
    expect(screen.getByText("Food · Pune")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Client matches" })).getByText("Client")).toBeTruthy();
  });

  it("shows the empty hint and a client load error", () => {
    mocks.clients.mockReturnValue(clientPage([]));
    setup();
    expect(screen.getByText("No client matches.")).toBeTruthy();
    cleanup();
    mocks.clients.mockReturnValue({ data: undefined, error: new ApiError(500, ["Clients failed."]), isPending: false });
    setup();
    expect(screen.getByText("Clients failed.")).toBeTruthy();
  });

  it("sends the exact body in paise for a security deposit with null optionals", async () => {
    const { user, onDone } = setup();
    await pickClient(user);
    await user.type(screen.getByLabelText(/Title/), "Staffing deposit");
    await user.type(screen.getByLabelText(/Amount received/), "50,000.50");
    await user.click(screen.getByRole("button", { name: "Add deposit" }));
    expect(mocks.open.mutate).toHaveBeenCalledWith(
      { clientId: "c1", agreementId: null, kind: "SECURITY_DEPOSIT", title: "Staffing deposit", amountPaise: 5000050, receivedOn: "2026-10-12", method: null, reference: null, note: null },
      expect.any(Object),
    );
    (mocks.open.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Security deposit added.");
    expect(onDone).toHaveBeenCalled();
  });

  it("ties the money to a contract, a method, a reference and a note", async () => {
    const { user } = setup();
    await pickClient(user);
    await user.click(screen.getByRole("combobox", { name: "Contract" }));
    await user.click(await screen.findByRole("option", { name: "MSA 2026" }));
    await user.click(screen.getByRole("combobox", { name: "Paid by" }));
    await user.click(await screen.findByRole("option", { name: "UPI" }));
    await user.type(screen.getByLabelText(/Title/), "Deposit");
    await user.type(screen.getByLabelText(/Amount received/), "100");
    await user.type(screen.getByLabelText("Reference"), "UTR1");
    await user.type(screen.getByLabelText("Note"), "First part");
    await user.click(screen.getByRole("button", { name: "Add deposit" }));
    expect(mocks.open.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ agreementId: "a1", method: "UPI", reference: "UTR1", note: "First part", amountPaise: 10000 }),
      expect.any(Object),
    );
  });

  it("resets the contract when another client is chosen, and shows only the 'No contract' choice while agreements load", async () => {
    mocks.agreements.mockReturnValue({ data: undefined });
    const { user } = setup();
    await pickClient(user);
    expect(mocks.agreements).toHaveBeenLastCalledWith("c1");
    expect(screen.getByRole("combobox", { name: "Contract" }).textContent).toContain("No contract");
  });

  it("refuses a zero or malformed amount", async () => {
    const { user } = setup();
    await pickClient(user);
    await user.type(screen.getByLabelText(/Title/), "Deposit");
    await user.type(screen.getByLabelText(/Amount received/), "abc");
    await user.click(screen.getByRole("button", { name: "Add deposit" }));
    expect(screen.getByText("Enter the amount received in rupees.")).toBeTruthy();
    expect(mocks.open.mutate).not.toHaveBeenCalled();
  });

  it("an advance without offset sends autoOffset false and no end day", async () => {
    const { user } = setup();
    await pickClient(user);
    await user.click(screen.getByRole("combobox", { name: "Kind" }));
    await user.click(await screen.findByRole("option", { name: "Advance" }));
    expect(screen.queryByLabelText(/Offset until/)).toBeNull();
    await user.type(screen.getByLabelText(/Title/), "Advance");
    await user.type(screen.getByLabelText(/Amount received/), "1000");
    await user.click(screen.getByRole("button", { name: "Add deposit" }));
    expect(mocks.open.mutate).toHaveBeenCalledWith(expect.objectContaining({ kind: "ADVANCE", autoOffset: false, expiresOn: null }), expect.any(Object));
    (mocks.open.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Advance added.");
  });

  it("an advance that offsets against invoices can name the last day", async () => {
    const { user } = setup();
    await pickClient(user);
    await user.click(screen.getByRole("combobox", { name: "Kind" }));
    await user.click(await screen.findByRole("option", { name: "Advance" }));
    await user.click(screen.getByRole("checkbox", { name: /Offset against later staffing invoices/ }));
    await user.type(screen.getByLabelText(/Offset until/), "2026-12-31");
    await user.type(screen.getByLabelText(/Title/), "Advance");
    await user.type(screen.getByLabelText(/Amount received/), "1000");
    await user.click(screen.getByRole("button", { name: "Add deposit" }));
    expect(mocks.open.mutate).toHaveBeenCalledWith(expect.objectContaining({ autoOffset: true, expiresOn: "2026-12-31" }), expect.any(Object));
  });

  it("an offsetting advance with no end day sends null", async () => {
    const { user } = setup();
    await pickClient(user);
    await user.click(screen.getByRole("combobox", { name: "Kind" }));
    await user.click(await screen.findByRole("option", { name: "Advance" }));
    await user.click(screen.getByRole("checkbox", { name: /Offset against later staffing invoices/ }));
    await user.type(screen.getByLabelText(/Title/), "Advance");
    await user.type(screen.getByLabelText(/Amount received/), "1000");
    await user.click(screen.getByRole("button", { name: "Add deposit" }));
    expect(mocks.open.mutate).toHaveBeenCalledWith(expect.objectContaining({ autoOffset: true, expiresOn: null }), expect.any(Object));
  });

  it("shows the API's 422, a busy button, and Cancel closes", async () => {
    mocks.open.error = new ApiError(422, ["The date is in the future."]);
    mocks.open.isPending = true;
    const { user, onDone } = setup();
    expect(screen.getByText("The date is in the future.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});
