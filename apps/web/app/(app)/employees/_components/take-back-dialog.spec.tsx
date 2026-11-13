// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { todayInIndia } from "@/lib/datetime";
import { TakeBackDialog } from "./take-back-dialog";
import type { AssetAssignment } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useTakeBackAsset: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let takeBack: Mutation;
const onOpenChange = vi.fn();
const assignment = { id: "a1", fromDate: "2026-03-01", asset: { type: "LAPTOP", tag: "LAP-0042" } } as unknown as AssetAssignment;
const show = (a: AssetAssignment | null) => render(<TakeBackDialog employeeId="e1" employeeName="Deepa Rao" assignment={a} onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  takeBack = { mutate: vi.fn(), isPending: false, error: null };
  q.useTakeBackAsset.mockImplementation(() => takeBack);
});
afterEach(cleanup);

describe("TakeBackDialog", () => {
  it("renders nothing without an assignment", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the asset and the person and bounds the date between the day it was given and today", () => {
    show(assignment);
    expect(screen.getByText("Take back laptop LAP-0042?")).toBeTruthy();
    expect(screen.getByText(/It leaves Deepa Rao's list/)).toBeTruthy();
    const day = screen.getByLabelText(/Taken back on/) as HTMLInputElement;
    expect(day.value).toBe(todayInIndia());
    expect(day.min).toBe("2026-03-01");
    expect(day.max).toBe(todayInIndia());
  });

  it("sends the chosen day and confirms the asset is back in stock", async () => {
    const user = userEvent.setup();
    show(assignment);
    const day = screen.getByLabelText(/Taken back on/);
    await user.clear(day);
    await user.type(day, "2026-03-15");
    await user.click(screen.getByRole("button", { name: "Take back" }));
    const [args, opts] = takeBack.mutate.mock.calls[0];
    expect(args).toEqual({ employeeId: "e1", assignmentId: "a1", returnedOn: "2026-03-15" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("LAP-0042 is back in stock.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("leaves the day out when the box was cleared", async () => {
    const user = userEvent.setup();
    show(assignment);
    await user.clear(screen.getByLabelText(/Taken back on/));
    // The date field is required, so submit the form directly to reach the handler.
    (screen.getByLabelText(/Taken back on/).closest("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(takeBack.mutate.mock.calls[0][0].returnedOn).toBeUndefined();
  });

  it("shows the API sentence for a refused day and a saving state", () => {
    takeBack = { mutate: vi.fn(), isPending: true, error: new ApiError(400, ["The day can't be before it was given out."]) };
    show(assignment);
    expect(screen.getByText(/can't be before it was given out/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });

  it("closes from Cancel", async () => {
    const user = userEvent.setup();
    show(assignment);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
