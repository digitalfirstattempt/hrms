// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "@fa/shared";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MoveRecruiterDialog } from "./move-recruiter-dialog";
import type { Employee, OrgNode } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useUpdateEmployee: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let update: Mutation;
const onOpenChange = vi.fn();

const node = (id: string, role: OrgNode["role"], reports: OrgNode[] = [], designation: string | null = null) =>
  ({ id, role, name: `Deepa ${id}`, designation, reports }) as unknown as OrgNode;
const tree = [node("boss", "BOSS", [node("mgr", "MANAGER", [node("tlA", "TL", [node("rec", "RECRUITER")], "North"), node("tlB", "TL"), node("tlC", "TL", [], "South")])])];
const recruiter = (over: Record<string, unknown> = {}) => ({ id: "rec", name: "Deepa rec", role: "RECRUITER", reportsTo: { id: "tlA", name: "Deepa tlA" }, ...over }) as unknown as Employee;
const show = (r: Employee | null, me: { id: string; role: Role } = { id: "boss", role: "BOSS" }) =>
  render(<MoveRecruiterDialog recruiter={r} onOpenChange={onOpenChange} tree={tree} me={me} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  update = { mutate: vi.fn(), isPending: false, error: null };
  q.useUpdateEmployee.mockImplementation(() => update);
});
afterEach(cleanup);

describe("MoveRecruiterDialog", () => {
  it("renders nothing without a recruiter", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the recruiter and current team lead and starts with Move disabled", () => {
    show(recruiter());
    expect(screen.getByText("Currently reports to Deepa tlA")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Move recruiter" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says no one when the recruiter has no team lead", () => {
    show(recruiter({ reportsTo: null }));
    expect(screen.getByText("Currently reports to no one")).toBeTruthy();
  });

  it("lists the other team leads, with designations, and leaves out the current one", async () => {
    const user = userEvent.setup();
    show(recruiter());
    await user.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: "Deepa tlB" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Deepa tlC · South" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Deepa tlA/ })).toBeNull();
  });

  it("moves the recruiter to the chosen team lead and thanks with the new name", async () => {
    const user = userEvent.setup();
    show(recruiter());
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Deepa tlB" }));
    await user.click(screen.getByRole("button", { name: "Move recruiter" }));
    const [args, opts] = update.mutate.mock.calls[0];
    expect(args).toEqual({ id: "rec", body: { reportsToId: "tlB" } });
    opts.onSuccess({ name: "Deepa rec", reportsTo: { name: "Deepa tlB" } });
    expect(toast.success).toHaveBeenCalledWith("Deepa rec now reports to Deepa tlB.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("falls back to a generic sentence when the answer has no team lead name", async () => {
    const user = userEvent.setup();
    show(recruiter());
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Deepa tlB" }));
    await user.click(screen.getByRole("button", { name: "Move recruiter" }));
    update.mutate.mock.calls[0][1].onSuccess({ name: "Deepa rec", reportsTo: null });
    expect(toast.success).toHaveBeenCalledWith("Deepa rec now reports to the new team lead.");
  });

  it("offers no one to a Team Lead caller who is not in the tree's manager path", () => {
    show(recruiter(), { id: "someone", role: "RECRUITER" });
    expect(screen.getByText("No other team lead available")).toBeTruthy();
  });

  it("shows the API error and a moving state while pending", () => {
    update = { mutate: vi.fn(), isPending: true, error: new ApiError(409, ["That team lead is at capacity."]) };
    show(recruiter());
    expect(screen.getByText(/That team lead is at capacity/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Moving…" })).toBeTruthy();
  });

  it("closes from Cancel", async () => {
    const user = userEvent.setup();
    show(recruiter());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
