// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeRecordAccess } from "./employee-record-access";
import type { Employee } from "./queries";

const q = vi.hoisted(() => ({ useSetRecordAccess: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
let save: Mutation;

const person = (over: Record<string, unknown> = {}) => ({ id: "emp-1", name: "Deepa", role: "RECRUITER", recordScope: null, branch: null, ...over }) as unknown as Employee;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  save = { mutate: vi.fn(), isPending: false, error: null };
  q.useSetRecordAccess.mockReturnValue(save);
});
afterEach(cleanup);

const saveButton = () => screen.getByRole("button", { name: /Save access|Saving…/ }) as HTMLButtonElement;
const choose = async (user: ReturnType<typeof userEvent.setup>, option: string) => {
  await user.click(screen.getByRole("combobox"));
  await user.click(await screen.findByRole("option", { name: option }));
};

describe("EmployeeRecordAccess", () => {
  it("renders nothing for a role without record scope", () => {
    const { container } = render(<EmployeeRecordAccess employee={person({ role: "MANAGER" })} />);
    expect(container.innerHTML).toBe("");
  });

  it("shows the role default for a Recruiter and a Team Lead", () => {
    const { unmount } = render(<EmployeeRecordAccess employee={person()} />);
    expect(screen.getByText(/Only the candidates and submissions they own\. \(the default for their role\)/)).toBeTruthy();
    expect(screen.getByRole("combobox").textContent).toContain("Role default (Own records)");
    unmount();
    render(<EmployeeRecordAccess employee={person({ role: "TL" })} />);
    expect(screen.getByRole("combobox").textContent).toContain("Role default (Team)");
  });

  it("keeps Save off until something changes", () => {
    render(<EmployeeRecordAccess employee={person({ recordScope: "TEAM", branch: "Pune" })} />);
    expect(saveButton().disabled).toBe(true);
    expect((screen.getByLabelText("Branch") as HTMLInputElement).value).toBe("Pune");
  });

  it("saves a chosen scope and sends a null branch when none is typed", async () => {
    const user = userEvent.setup();
    render(<EmployeeRecordAccess employee={person()} />);
    await choose(user, "Whole agency");
    expect(screen.getByText("Every candidate and submission in the agency.")).toBeTruthy();
    await user.click(saveButton());
    const [body, opts] = save.mutate.mock.calls[0];
    expect(body).toEqual({ id: "emp-1", recordScope: "AGENCY", branch: null });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Record access saved for Deepa.");
  });

  it("blocks Branch visibility without a branch name and shows why", async () => {
    const user = userEvent.setup();
    render(<EmployeeRecordAccess employee={person()} />);
    await choose(user, "Branch");
    expect(screen.getByText("Enter the branch to give branch-wide access.")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    await user.type(screen.getByLabelText("Branch"), "  Pune ");
    expect(saveButton().disabled).toBe(false);
    await user.click(saveButton());
    expect(save.mutate.mock.calls[0][0]).toEqual({ id: "emp-1", recordScope: "BRANCH", branch: "Pune" });
  });

  it("does not send when the form is submitted while the branch is missing", async () => {
    const user = userEvent.setup();
    render(<EmployeeRecordAccess employee={person({ recordScope: "BRANCH", branch: "Pune" })} />);
    await user.clear(screen.getByLabelText("Branch"));
    await user.type(screen.getByLabelText("Branch"), "{Enter}");
    expect(save.mutate).not.toHaveBeenCalled();
  });

  it("returns to the role default by sending a null scope", async () => {
    const user = userEvent.setup();
    render(<EmployeeRecordAccess employee={person({ recordScope: "TEAM" })} />);
    await choose(user, "Role default (Own records)");
    await user.click(saveButton());
    expect(save.mutate.mock.calls[0][0]).toEqual({ id: "emp-1", recordScope: null, branch: null });
  });

  it("shows the API's sentence for a refused save and a Saving… state", () => {
    save.error = new ApiError(400, ["Branch is required for branch access."]);
    save.isPending = true;
    render(<EmployeeRecordAccess employee={person({ branch: "Pune" })} />);
    expect(screen.getByText("Branch is required for branch access.")).toBeTruthy();
    expect(saveButton().textContent).toBe("Saving…");
    expect(saveButton().disabled).toBe(true);
  });
});
