// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeFormSheet } from "./employee-form-sheet";
import type { Employee, OrgNode } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; isError: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, isError: false, error: null });
const q = vi.hoisted(() => ({ useCreateEmployee: vi.fn(), useUpdateEmployee: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
const onOpenChange = vi.fn();

const node = (id: string, role: OrgNode["role"], reports: OrgNode[] = [], designation: string | null = null) =>
  ({ id, role, name: `Deepa ${id}`, designation, reports }) as unknown as OrgNode;
const oneTl = [node("boss", "BOSS", [node("mgr", "MANAGER", [node("tlA", "TL", [node("rec", "RECRUITER")], "North")])])];
const twoTls = [node("boss", "BOSS", [node("mgr", "MANAGER", [node("tlA", "TL", [node("rec", "RECRUITER")], "North"), node("tlB", "TL")])])];

const owner = { id: "boss", role: "BOSS" as const };
const manager = { id: "mgr", role: "MANAGER" as const };
const emp = (over: Record<string, unknown> = {}) =>
  ({
    id: "rec",
    name: "Deepa rec",
    email: "rec@example.com",
    role: "RECRUITER",
    reportsTo: { id: "tlA", name: "Deepa tlA" },
    joiningDate: "2026-02-01",
    department: "Hiring",
    designation: "Sourcer",
    employeeType: "INTERN",
    paymentFrequency: "WEEKLY",
    shiftStart: "09:00",
    shiftEnd: "17:30",
    ...over,
  }) as unknown as Employee;

const show = (props: { employee?: Employee; tree?: OrgNode[]; me?: { id: string; role: "BOSS" | "MANAGER" }; open?: boolean } = {}) =>
  render(<EmployeeFormSheet open={props.open ?? true} onOpenChange={onOpenChange} employee={props.employee} tree={props.tree ?? oneTl} me={props.me ?? owner} />);
const field = (label: string | RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const fillBasics = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(field(/^Full name/), "Deepa New");
  await user.type(field(/^Work email/), "new@example.com");
  await user.type(field(/^First password/), "secret-pass");
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  q.useCreateEmployee.mockImplementation(() => create);
  q.useUpdateEmployee.mockImplementation(() => update);
});
afterEach(cleanup);

describe("EmployeeFormSheet add", () => {
  it("renders nothing while closed", () => {
    show({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens as Add employee with a password field and a recruiter default", () => {
    show();
    expect(screen.getByText("Add employee", { selector: "h2" })).toBeTruthy();
    expect(field(/^First password/).minLength).toBe(8);
    expect(screen.getByRole("combobox", { name: /^Role/ }).textContent).toContain("Recruiter");
    expect(screen.getByText(/The Owner can always sign in|India time\. They can sign in and use the app only during it/)).toBeTruthy();
  });

  it("creates a recruiter and picks the only team lead automatically", async () => {
    const user = userEvent.setup();
    show();
    await fillBasics(user);
    expect(screen.getByRole("combobox", { name: /^Reports to/ }).textContent).toContain("Deepa tlA · North");
    await user.type(field("Department"), "Hiring");
    await user.type(field("Designation"), "Sourcer");
    await user.type(field("Joining date"), "2026-05-04");
    await user.type(field("Starts"), "10:00");
    await user.type(field("Ends"), "18:00");
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    const [body, opts] = create.mutate.mock.calls[0];
    expect(body).toEqual({
      name: "Deepa New",
      email: "new@example.com",
      password: "secret-pass",
      role: "RECRUITER",
      reportsToId: "tlA",
      joiningDate: "2026-05-04",
      department: "Hiring",
      designation: "Sourcer",
      employeeType: "FULL_TIME",
      paymentFrequency: "MONTHLY",
      shiftStart: "10:00",
      shiftEnd: "18:00",
    });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Employee added.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends nulls for the optional fields left empty", async () => {
    const user = userEvent.setup();
    show();
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ joiningDate: null, department: null, designation: null, shiftStart: null, shiftEnd: null });
  });

  it("makes the person choose among several team leads", async () => {
    const user = userEvent.setup();
    show({ tree: twoTls });
    await fillBasics(user);
    expect(screen.getByRole("combobox", { name: /^Reports to/ }).textContent).toContain("Choose a team lead");
    await user.click(screen.getByRole("combobox", { name: /^Reports to/ }));
    expect(screen.getByRole("option", { name: "Deepa tlA · North" })).toBeTruthy();
    await user.click(screen.getByRole("option", { name: "Deepa tlB" }));
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(create.mutate.mock.calls[0][0].reportsToId).toBe("tlB");
  });

  it("says no one is available when there is nobody to report to", () => {
    show({ tree: [node("boss", "BOSS")] });
    expect(screen.getByRole("combobox", { name: /^Reports to/ }).textContent).toContain("No one available");
  });

  it("changes the manager label and the line when the role changes", async () => {
    const user = userEvent.setup();
    show({ tree: twoTls });
    await user.click(screen.getByRole("combobox", { name: /^Role/ }));
    await user.click(screen.getByRole("option", { name: "Team Lead" }));
    expect(screen.getByRole("combobox", { name: /^Reports to/ }).textContent).toContain("Deepa mgr");
  });

  it("drops a chosen manager that no longer fits after the role changes", async () => {
    const user = userEvent.setup();
    show({ tree: twoTls });
    await user.click(screen.getByRole("combobox", { name: /^Reports to/ }));
    await user.click(screen.getByRole("option", { name: "Deepa tlB" }));
    await user.click(screen.getByRole("combobox", { name: /^Role/ }));
    await user.click(screen.getByRole("option", { name: "Team Lead" }));
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ role: "TL", reportsToId: "mgr" });
  });

  it("keeps a chosen manager when the new role still allows them", async () => {
    const user = userEvent.setup();
    show({ tree: twoTls });
    await user.click(screen.getByRole("combobox", { name: /^Reports to/ }));
    await user.click(screen.getByRole("option", { name: "Deepa tlB" }));
    await user.click(screen.getByRole("combobox", { name: /^Role/ }));
    await user.click(screen.getByRole("option", { name: "Recruiter" }));
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(create.mutate.mock.calls[0][0].reportsToId).toBe("tlB");
  });

  it("has no Reports to field for the Owner role and says the Owner is exempt from the shift", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("combobox", { name: /^Role/ }));
    await user.click(screen.getByRole("option", { name: "Owner" }));
    expect(screen.queryByRole("combobox", { name: /^Reports to/ })).toBeNull();
    expect(screen.getByText(/The Owner can always sign in, whatever the shift/)).toBeTruthy();
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ role: "BOSS", reportsToId: null });
  });

  it("sends the chosen employee type and payment frequency", async () => {
    const user = userEvent.setup();
    show();
    await fillBasics(user);
    await user.click(screen.getByRole("combobox", { name: /^Employee type/ }));
    await user.click(screen.getByRole("option", { name: /Intern/ }));
    await user.click(screen.getByRole("combobox", { name: /^Payment frequency/ }));
    await user.click(screen.getByRole("option", { name: /Weekly/ }));
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ employeeType: "INTERN", paymentFrequency: "WEEKLY" });
  });

  it("limits a Manager to the roles a Manager may hand out", async () => {
    const user = userEvent.setup();
    show({ me: manager });
    await user.click(screen.getByRole("combobox", { name: /^Role/ }));
    expect(screen.queryByRole("option", { name: "Owner" })).toBeNull();
    expect(screen.getByRole("option", { name: "Recruiter" })).toBeTruthy();
  });

  it("shows the API error, the saving state and closes from Cancel", async () => {
    const user = userEvent.setup();
    create = { ...mut(), isPending: true, isError: true, error: new ApiError(409, ["That email is already in use."]) };
    show();
    expect(screen.getByText(/That email is already in use/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("EmployeeFormSheet edit", () => {
  it("prefills the person, has no password field and saves only the profile", async () => {
    const user = userEvent.setup();
    show({ employee: emp() });
    expect(screen.getByText("Edit employee", { selector: "h2" })).toBeTruthy();
    expect(screen.queryByLabelText(/First password/)).toBeNull();
    expect(field(/^Full name/).value).toBe("Deepa rec");
    expect(field(/^Work email/).value).toBe("rec@example.com");
    expect(field("Joining date").value).toBe("2026-02-01");
    expect(field("Starts").value).toBe("09:00");
    expect(screen.getByRole("combobox", { name: /^Employee type/ }).textContent).toContain("Intern");
    expect(screen.getByRole("combobox", { name: /^Payment frequency/ }).textContent).toContain("Weekly");
    await user.clear(field("Designation"));
    await user.type(field("Designation"), "Senior sourcer");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const [args, opts] = update.mutate.mock.calls[0];
    expect(args.id).toBe("rec");
    expect(args.body).toMatchObject({ name: "Deepa rec", reportsToId: "tlA", designation: "Senior sourcer", employeeType: "INTERN", paymentFrequency: "WEEKLY", shiftStart: "09:00", shiftEnd: "17:30" });
    expect(args.body).not.toHaveProperty("password");
    expect(create.mutate).not.toHaveBeenCalled();
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Employee updated.");
  });

  it("works for a person with no optional details or reporting line", async () => {
    const user = userEvent.setup();
    show({ employee: emp({ reportsTo: null, joiningDate: null, department: null, designation: null, shiftStart: null, shiftEnd: null }), tree: twoTls });
    expect(field("Department").value).toBe("");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update.mutate.mock.calls[0][0].body).toMatchObject({ reportsToId: null, joiningDate: null, department: null, shiftStart: null });
  });

  it("leaves the person out of their own manager choices", async () => {
    const user = userEvent.setup();
    const tree = [node("boss", "BOSS", [node("mgr", "MANAGER", [node("tlA", "TL", [node("rec", "RECRUITER")]), node("tlB", "TL")])])];
    show({ employee: emp({ id: "tlA", role: "TL", reportsTo: { id: "mgr", name: "Deepa mgr" } }), tree });
    await user.click(screen.getByRole("combobox", { name: /^Role/ }));
    await user.click(screen.getByRole("option", { name: "Manager" }));
    expect(screen.getByRole("combobox", { name: /^Reports to/ }).textContent).toContain("Deepa boss");
  });
});
