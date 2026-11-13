// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { todayInIndia } from "@/lib/datetime";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AssignAssetForm } from "./assign-asset-form";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useAssignAsset: vi.fn(), useAvailableAssets: vi.fn(), useCreateAsset: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let assign: Mutation;
let create: Mutation;
const onDone = vi.fn();
const stock = (items: unknown[]) => ({ data: { items }, isPending: false, error: null });
const laptop = { id: "as1", type: "LAPTOP", tag: "LAP-0042", serial: "SN123" };
const phone = { id: "as2", type: "MOBILE", tag: "PH-0007", serial: null };

const show = () => render(<AssignAssetForm employeeId="e1" employeeName="Deepa Rao" onDone={onDone} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  assign = { mutate: vi.fn(), isPending: false, error: null };
  create = { mutate: vi.fn(), isPending: false, error: null };
  q.useAssignAsset.mockImplementation(() => assign);
  q.useCreateAsset.mockImplementation(() => create);
  q.useAvailableAssets.mockReturnValue(stock([laptop, phone]));
});
afterEach(cleanup);

describe("AssignAssetForm", () => {
  it("lists the stock with serial numbers and keeps Assign off until one is chosen", () => {
    show();
    expect(screen.getByText("Laptop · LAP-0042")).toBeTruthy();
    expect(screen.getByText("Serial SN123")).toBeTruthy();
    expect(screen.getByText("No serial number")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Assign" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText(/Given on/) as HTMLInputElement).value).toBe(todayInIndia());
    expect((screen.getByLabelText(/Given on/) as HTMLInputElement).max).toBe(todayInIndia());
  });

  it("assigns the chosen asset on the chosen day and says who got it", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByText("Laptop · LAP-0042"));
    const day = screen.getByLabelText(/Given on/);
    await user.clear(day);
    await user.type(day, "2026-03-02");
    await user.click(screen.getByRole("button", { name: "Assign" }));
    const [body, opts] = assign.mutate.mock.calls[0];
    expect(body).toEqual({ employeeId: "e1", assetId: "as1", fromDate: "2026-03-02" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("LAP-0042 assigned to Deepa Rao.");
    expect(onDone).toHaveBeenCalled();
  });

  it("sends no day when the date was cleared", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByText("Mobile phone · PH-0007"));
    await user.clear(screen.getByLabelText(/Given on/));
    (screen.getByLabelText(/Given on/).closest("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(assign.mutate.mock.calls[0][0]).toEqual({ employeeId: "e1", assetId: "as2", fromDate: undefined });
  });

  it("does nothing when submitted with no asset chosen", () => {
    show();
    (screen.getByLabelText(/Given on/).closest("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(assign.mutate).not.toHaveBeenCalled();
  });

  it("searches the stock after typing settles", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByPlaceholderText("Search by tag or serial number"), " LAP ");
    await waitFor(() => expect(q.useAvailableAssets).toHaveBeenLastCalledWith("LAP"));
  });

  it("explains an empty stock and a search with no match", async () => {
    const user = userEvent.setup();
    q.useAvailableAssets.mockReturnValue(stock([]));
    show();
    expect(screen.getByText("Nothing is in stock. Add a new asset.")).toBeTruthy();
    await user.type(screen.getByPlaceholderText("Search by tag or serial number"), "zzz");
    await waitFor(() => expect(screen.getByText("No asset in stock matches.")).toBeTruthy());
  });

  it("shows the API's 409 when the asset was taken meanwhile and a pending label", () => {
    assign = { mutate: vi.fn(), isPending: true, error: new ApiError(409, ["That asset is already held."]) };
    show();
    expect(screen.getByText(/That asset is already held/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Assigning…" })).toBeTruthy();
  });

  it("closes from Cancel", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDone).toHaveBeenCalled();
  });
});

describe("AssignAssetForm new asset", () => {
  const openNew = async (user: ReturnType<typeof userEvent.setup>) => {
    show();
    await user.click(screen.getByRole("button", { name: "Add a new asset" }));
  };

  it("swaps in the new asset form and goes back", async () => {
    const user = userEvent.setup();
    await openNew(user);
    expect(screen.getByLabelText(/Asset tag/)).toBeTruthy();
    expect(screen.queryByLabelText(/Given on/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText(/Given on/)).toBeTruthy();
  });

  it("creates the asset with the chosen kind, then comes back with it already chosen", async () => {
    const user = userEvent.setup();
    await openNew(user);
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Mobile phone" }));
    await user.type(screen.getByLabelText(/Asset tag/), "ph-0099");
    await user.type(screen.getByLabelText("Serial number"), "SN9");
    await user.type(screen.getByLabelText("Notes"), "Screen guard fitted");
    await user.click(screen.getByRole("button", { name: "Add asset" }));
    const [body, opts] = create.mutate.mock.calls[0];
    expect(body).toEqual({ type: "MOBILE", tag: "ph-0099", serial: "SN9", notes: "Screen guard fitted" });
    const { act } = await import("@testing-library/react");
    act(() => opts.onSuccess({ id: "as9", type: "MOBILE", tag: "PH-0099", serial: "SN9" }));
    expect(toast.success).toHaveBeenCalledWith("PH-0099 added to stock.");
    expect(screen.getByLabelText(/Given on/)).toBeTruthy();
    expect(screen.getByText("Mobile phone · PH-0099")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Assign" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("defaults the kind to laptop and shows the API error and pending label", async () => {
    const user = userEvent.setup();
    create = { mutate: vi.fn(), isPending: true, error: new ApiError(409, ["That tag already exists."]) };
    await openNew(user);
    expect(screen.getByRole("combobox").textContent).toContain("Laptop");
    expect(screen.getByText(/That tag already exists/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Adding…" })).toBeTruthy();
  });
});
