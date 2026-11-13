// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientFormSheet } from "./client-form-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });
const mocks = vi.hoisted(() => ({ role: "BOSS" as string, useCreateClient: vi.fn(), useUpdateClient: vi.fn(), useManagerOptions: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => ({ useCreateClient: mocks.useCreateClient, useUpdateClient: mocks.useUpdateClient, useManagerOptions: mocks.useManagerOptions }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));

let create: Mutation;
let update: Mutation;
const onOpenChange = vi.fn();
const onSaved = vi.fn();

const client = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  name: "Deepa Foods",
  status: "ON_HOLD",
  serviceType: "BOTH",
  feeModel: "PER_SELECTION",
  manager: { id: "m1", name: "Deepa Manager" },
  industry: "FMCG",
  city: "Pune",
  state: "Maharashtra",
  address: "Baner, Pune",
  gstin: "27AAPFU0939F1ZV",
  feePaise: 2500050,
  billingDays: 45,
  creditDays: 30,
  targetJoinings: 20,
  closingDate: "2026-12-31",
  contractStartsOn: "2026-01-01",
  contractEndsOn: "2026-12-31",
  ...over,
});
const show = (c: unknown = null) => render(<ClientFormSheet client={c as never} open onOpenChange={onOpenChange} onSaved={onSaved} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
  create = mut();
  update = mut();
  mocks.useCreateClient.mockReturnValue(create);
  mocks.useUpdateClient.mockReturnValue(update);
  mocks.useManagerOptions.mockReturnValue({ data: { items: [{ id: "m1", name: "Deepa Manager" }, { id: "m2", name: "Deepa Other" }] } });
});
afterEach(cleanup);

describe("ClientFormSheet add", () => {
  it("only the name is needed; it sends defaults, nulls and the Owner as the manager", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByText("Add client", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    await user.type(screen.getByLabelText(/^Client name/), "  Deepa Textiles ");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(create.mutate).toHaveBeenCalledWith(
      {
        name: "Deepa Textiles",
        status: "ACTIVE",
        serviceType: "RECRUITMENT",
        feeModel: "PER_JOINING",
        managerId: "me",
        industry: null,
        city: null,
        state: null,
        address: null,
        gstin: null,
        feePaise: null,
        billingDays: null,
        creditDays: null,
        targetJoinings: null,
        closingDate: null,
        contractStartsOn: null,
        contractEndsOn: null,
      },
      expect.any(Object),
    );
    (create.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void }).onSuccess({ name: "Deepa Textiles", feePaise: null });
    expect(toast.success).toHaveBeenCalledWith("Deepa Textiles added.");
    expect(onSaved).toHaveBeenCalled();
  });

  it("sends every chosen value, with the fee in paise, numbers as numbers and the picked manager", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa Foods");
    await user.type(screen.getByLabelText("Industry"), "FMCG");
    await user.type(screen.getByLabelText("City"), "Pune");
    await user.type(screen.getByLabelText("State"), "Maharashtra");
    await user.type(screen.getByLabelText("Address"), "Baner");
    await user.type(screen.getByLabelText("GSTIN"), "27AAPFU0939F1ZV");
    await user.type(screen.getByLabelText("Fee (₹)"), "25,000.50");
    await user.type(screen.getByLabelText("Billing days"), "45");
    await user.type(screen.getByLabelText("Credit days"), "30");
    await user.type(screen.getByLabelText("Target joinings"), "20");
    fireEvent.change(screen.getByLabelText("Contract starts"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("Contract ends"), { target: { value: "2026-12-31" } });
    fireEvent.change(screen.getByLabelText("Closing date"), { target: { value: "2026-12-31" } });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(screen.getByRole("option", { name: "On hold" }));
    await user.click(screen.getByRole("combobox", { name: "Service" }));
    await user.click(screen.getByRole("option", { name: "Payroll Staffing" }));
    await user.click(screen.getByRole("combobox", { name: "Fee model" }));
    await user.click(screen.getByRole("option", { name: "Per selection" }));
    await user.click(screen.getByRole("combobox", { name: /^Manager/ }));
    await user.click(screen.getByRole("option", { name: "Deepa Other" }));
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(create.mutate.mock.calls[0]![0]).toEqual({
      name: "Deepa Foods",
      status: "ON_HOLD",
      serviceType: "PAYROLL_STAFFING",
      feeModel: "PER_SELECTION",
      managerId: "m2",
      industry: "FMCG",
      city: "Pune",
      state: "Maharashtra",
      address: "Baner",
      gstin: "27AAPFU0939F1ZV",
      feePaise: 2500050,
      billingDays: 45,
      creditDays: 30,
      targetJoinings: 20,
      closingDate: "2026-12-31",
      contractStartsOn: "2026-01-01",
      contractEndsOn: "2026-12-31",
    });
  });

  it("refuses a fee that is not rupees and sends nothing", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa Foods");
    await user.type(screen.getByLabelText("Fee (₹)"), "12.345");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(screen.getByText("Enter the fee in rupees, like 25000 or 25000.50.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText("Fee (₹)"));
    await user.type(screen.getByLabelText("Fee (₹)"), "100");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(screen.queryByText(/Enter the fee in rupees/)).toBeNull();
    expect(create.mutate).toHaveBeenCalled();
  });

  it("a Manager has no manager picker and the body carries no managerId", async () => {
    const user = userEvent.setup();
    mocks.role = "MANAGER";
    show();
    expect(screen.queryByRole("combobox", { name: /^Manager/ })).toBeNull();
    await user.type(screen.getByLabelText(/^Client name/), "Deepa Foods");
    await user.click(screen.getByRole("button", { name: "Add client" }));
    expect(create.mutate.mock.calls[0]![0]).not.toHaveProperty("managerId");
    expect(mocks.useManagerOptions).toHaveBeenCalledWith(false);
  });

  it("shows the API error beside the name for a 409, the saving state and Cancel", async () => {
    create.error = new ApiError(409, ["A client with this name exists."], undefined, { name: ["A client with this name exists."] });
    create.isPending = true;
    show();
    expect(screen.getByText("A client with this name exists.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("ClientFormSheet edit", () => {
  it("fills the form from the client, shows the fee in rupees and sends an update by id", async () => {
    const user = userEvent.setup();
    show(client());
    expect(screen.getByText("Edit client", { selector: "[data-slot=sheet-title]" })).toBeTruthy();
    expect((screen.getByLabelText("Fee (₹)") as HTMLInputElement).value).toBe("25000.50");
    expect((screen.getByLabelText("Billing days") as HTMLInputElement).value).toBe("45");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate).toHaveBeenCalledWith(
      {
        id: "c1",
        body: {
          name: "Deepa Foods",
          status: "ON_HOLD",
          serviceType: "BOTH",
          feeModel: "PER_SELECTION",
          managerId: "m1",
          industry: "FMCG",
          city: "Pune",
          state: "Maharashtra",
          address: "Baner, Pune",
          gstin: "27AAPFU0939F1ZV",
          feePaise: 2500050,
          billingDays: 45,
          creditDays: 30,
          targetJoinings: 20,
          closingDate: "2026-12-31",
          contractStartsOn: "2026-01-01",
          contractEndsOn: "2026-12-31",
        },
      },
      expect.any(Object),
    );
    (update.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void }).onSuccess({ name: "Deepa Foods", feePaise: 2500050 });
    expect(toast.success).toHaveBeenCalledWith("Deepa Foods updated.");
  });

  it("keeps a former manager choosable when they are not in the active list", async () => {
    const user = userEvent.setup();
    show(client({ manager: { id: "gone", name: "Deepa Left" } }));
    await user.click(screen.getByRole("combobox", { name: /^Manager/ }));
    expect(screen.getByRole("option", { name: "Deepa Left" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Deepa Manager" })).toBeTruthy();
  });

  it("works without the manager list loaded and with a client with no optional values", () => {
    mocks.useManagerOptions.mockReturnValue({ data: undefined });
    show(client({ feePaise: null, industry: null, city: null, state: null, address: null, gstin: null, billingDays: null, creditDays: null, targetJoinings: null, closingDate: null, contractStartsOn: null, contractEndsOn: null, manager: { id: "me", name: "Deepa Owner" } }));
    expect((screen.getByLabelText("Fee (₹)") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Contract ends") as HTMLInputElement).value).toBe("");
  });

  it("a Manager's changed fee is held for approval and the toast says so", async () => {
    const user = userEvent.setup();
    mocks.role = "MANAGER";
    show(client());
    expect(screen.getByText("A new fee is sent for approval before it applies.")).toBeTruthy();
    await user.clear(screen.getByLabelText("Fee (₹)"));
    await user.type(screen.getByLabelText("Fee (₹)"), "30000");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate.mock.calls[0]![0].body.feePaise).toBe(3000000);
    expect(update.mutate.mock.calls[0]![0].body).not.toHaveProperty("managerId");
    (update.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void }).onSuccess({ name: "Deepa Foods", feePaise: 2500050 });
    expect(toast.success).toHaveBeenCalledWith("Deepa Foods updated. The new fee is waiting for approval.");
  });

  it("a Manager who leaves the fee alone gets the plain toast", async () => {
    const user = userEvent.setup();
    mocks.role = "MANAGER";
    show(client());
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    (update.mutate.mock.calls[0]![1] as { onSuccess: (c: unknown) => void }).onSuccess({ name: "Deepa Foods", feePaise: 2500050 });
    expect(toast.success).toHaveBeenCalledWith("Deepa Foods updated.");
  });

  it("is not rendered while closed", () => {
    render(<ClientFormSheet client={null} open={false} onOpenChange={onOpenChange} onSaved={onSaved} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
