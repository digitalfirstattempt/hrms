// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeAssets } from "./employee-assets";

const m = vi.hoisted(() => ({ useEmployeeAssets: vi.fn(), clamp: vi.fn(), formDone: undefined as undefined | (() => void), takeBack: undefined as undefined | { assignment: { id: string } | null; onOpenChange: (o: boolean) => void } }));
vi.mock("./queries", () => ({ useEmployeeAssets: m.useEmployeeAssets }));
vi.mock("@/lib/pagination", () => ({ useClampPage: m.clamp }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./assign-asset-form", () => ({
  AssignAssetForm: (p: { onDone: () => void }) => {
    m.formDone = p.onDone;
    return <div data-testid="assign-form" />;
  },
}));
vi.mock("./take-back-dialog", () => ({
  TakeBackDialog: (p: NonNullable<typeof m.takeBack>) => {
    m.takeBack = p;
    return <div data-testid="take-back" data-id={p.assignment?.id ?? ""} />;
  },
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  asset: { type: "LAPTOP", tag: "LAP-0042", serial: "SN123" },
  fromDate: "2026-03-01",
  assignedBy: { name: "Deepa Owner" },
  assignedAt: "2026-03-01T20:00:00.000Z",
  returnedOn: null,
  returnedBy: null,
  returnedAt: null,
  ...over,
});
const result = (items: unknown[], total = items.length) => ({ data: { items, total, page: 1, pageSize: 10 }, isPending: false, error: null });
const show = (props: Partial<{ mayManage: boolean; mayAssign: boolean }> = {}) =>
  render(<EmployeeAssets employeeId="e1" employeeName="Deepa Rao" mayManage={props.mayManage ?? true} mayAssign={props.mayAssign ?? true} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  m.useEmployeeAssets.mockReturnValue(result([row()]));
});
afterEach(cleanup);

describe("EmployeeAssets", () => {
  it("shows skeletons while loading", () => {
    m.useEmployeeAssets.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = show();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(2);
  });

  it("shows the API error", () => {
    m.useEmployeeAssets.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Assets are unavailable."]) });
    show();
    expect(screen.getByText(/Assets are unavailable/)).toBeTruthy();
  });

  it("shows No access for a 403", () => {
    m.useEmployeeAssets.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["no"]) });
    show();
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("invites the first assignment for a manager and says plainly 'No assets' for the person", () => {
    m.useEmployeeAssets.mockReturnValue(result([]));
    show();
    expect(screen.getByText("No assets yet. Assign the first one.")).toBeTruthy();
    cleanup();
    show({ mayManage: false, mayAssign: false });
    expect(screen.getByText("No assets.")).toBeTruthy();
    expect(screen.getByText(/The Owner or your manager gives it out/)).toBeTruthy();
  });

  it("lists a held asset with serial, who gave it and the India-time stamp", () => {
    show();
    expect(screen.getByText("Laptop")).toBeTruthy();
    expect(screen.getByText("LAP-0042")).toBeTruthy();
    expect(screen.getByText("Serial SN123")).toBeTruthy();
    expect(screen.getByText("Holding")).toBeTruthy();
    // 20:00 UTC on 1 Mar is 01:30 on 2 Mar in Kolkata.
    expect(screen.getByText(/Given 1 Mar 2026 by Deepa Owner · 2 Mar 2026/)).toBeTruthy();
    expect(screen.getByText(/An asset is held by one person at a time/)).toBeTruthy();
  });

  it("shows a returned asset with who took it back and no Take back button", () => {
    m.useEmployeeAssets.mockReturnValue(
      result([row({ asset: { type: "MOBILE", tag: "PH-1", serial: null }, returnedOn: "2026-04-01", returnedBy: { name: "Deepa Mgr" }, returnedAt: "2026-04-01T05:00:00.000Z" })]),
    );
    show();
    expect(screen.getByText("Returned")).toBeTruthy();
    expect(screen.getByText(/Taken back 1 Apr 2026 by Deepa Mgr/)).toBeTruthy();
    expect(screen.queryByText(/Serial/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Take back/ })).toBeNull();
  });

  it("opens the take back dialog for the row and clears it on close", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Take back LAP-0042" }));
    expect(screen.getByTestId("take-back").dataset.id).toBe("a1");
    const { act } = await import("@testing-library/react");
    act(() => m.takeBack?.onOpenChange(true));
    expect(screen.getByTestId("take-back").dataset.id).toBe("a1");
    act(() => m.takeBack?.onOpenChange(false));
    expect(screen.getByTestId("take-back").dataset.id).toBe("");
  });

  it("hides Take back and Assign without permission", () => {
    show({ mayManage: false, mayAssign: false });
    expect(screen.queryByRole("button", { name: /Take back/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Assign asset/ })).toBeNull();
  });

  it("opens the assign form, hides the button meanwhile and returns to page 1 when done", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Assign asset/ }));
    expect(screen.getByTestId("assign-form")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Assign asset/ })).toBeNull();
    const { act } = await import("@testing-library/react");
    act(() => m.formDone?.());
    expect(screen.queryByTestId("assign-form")).toBeNull();
    expect(screen.getByRole("button", { name: /Assign asset/ })).toBeTruthy();
    expect(m.useEmployeeAssets).toHaveBeenLastCalledWith("e1", 1, 10);
  });

  it("pages through a long list", async () => {
    const user = userEvent.setup();
    m.useEmployeeAssets.mockReturnValue(result([row(), row({ id: "a2", asset: { type: "LAPTOP", tag: "LAP-2", serial: null } })], 25));
    show();
    const list = screen.getAllByRole("list")[0] as HTMLElement;
    expect(within(list).getAllByRole("listitem").length).toBe(2);
    expect(screen.getByText("Showing 1–10 of 25")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(m.useEmployeeAssets).toHaveBeenLastCalledWith("e1", 2, 10);
  });
});
