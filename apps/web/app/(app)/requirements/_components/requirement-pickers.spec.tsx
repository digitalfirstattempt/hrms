// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AssigneeFilter } from "./assignee-filter";
import { AssigneePicker } from "./assignee-picker";
import { ClientFilter } from "./client-filter";
import { ClientPicker } from "./client-picker";

const q = vi.hoisted(() => ({
  useAssignablePeople: vi.fn(),
  useStaffName: vi.fn(),
  useClientOptions: vi.fn(),
  useClientName: vi.fn(),
}));
vi.mock("./queries", () => ({ ...q, PICKER_SIZE: 8 }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "MANAGER" }) }));

const person = (id: string, name: string, role = "RECRUITER") => ({ id, name, role });
const clientRow = (id: string, name: string, industry: string | null = null, city: string | null = null) => ({ id, name, industry, city });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  q.useStaffName.mockReturnValue({ data: undefined, isError: false });
  q.useClientName.mockReturnValue({ data: undefined, isError: false });
});
afterEach(cleanup);

describe("AssigneeFilter", () => {
  it("lists the people the caller may assign and marks the caller", async () => {
    q.useAssignablePeople.mockReturnValue({ people: [person("me", "Deepa Manager", "MANAGER"), person("r1", "Deepa Recruiter")], truncated: false });
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<AssigneeFilter value={undefined} onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Filter by assignee" }));
    expect(screen.getByRole("option", { name: "Deepa Manager (you)" })).toBeTruthy();
    await user.click(screen.getByRole("option", { name: "Deepa Recruiter" }));
    expect(onChange).toHaveBeenCalledWith("r1");
  });

  it("clears the filter with the all row", async () => {
    q.useAssignablePeople.mockReturnValue({ people: [person("r1", "Deepa Recruiter")], truncated: false });
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<AssigneeFilter value="r1" onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Filter by assignee" }));
    await user.click(screen.getByRole("option", { name: "Anyone assigned" }));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it("offers a search box when there are more people than one page and searches on the server", async () => {
    q.useAssignablePeople.mockReturnValue({ people: [person("r1", "Deepa Recruiter")], truncated: true });
    const user = userEvent.setup();
    render(<AssigneeFilter value={undefined} onChange={vi.fn()} />);
    await user.type(screen.getByLabelText("Find person"), "dee");
    await vi.waitFor(() => expect(q.useAssignablePeople).toHaveBeenLastCalledWith({ id: "me", role: "MANAGER" }, true, "dee"));
  });

  it("looks up a chosen person who is not on the page", () => {
    q.useAssignablePeople.mockReturnValue({ people: [person("r1", "Deepa Recruiter")], truncated: false });
    q.useStaffName.mockImplementation((id: string | undefined) => ({ data: id === "r9" ? person("r9", "Deepa Elsewhere") : undefined, isError: false }));
    render(<AssigneeFilter value="r9" onChange={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Filter by assignee" }).textContent).toBe("Deepa Elsewhere");
  });

  it("says Unavailable when the chosen person cannot be read", () => {
    q.useAssignablePeople.mockReturnValue({ people: [], truncated: false });
    q.useStaffName.mockReturnValue({ data: undefined, isError: true });
    render(<AssigneeFilter value="gone" onChange={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Filter by assignee" }).textContent).toBe("Unavailable");
  });

  it("does not look anyone up while the people are loading", () => {
    q.useAssignablePeople.mockReturnValue({ people: undefined, truncated: false });
    render(<AssigneeFilter value="r1" onChange={vi.fn()} />);
    expect(q.useStaffName).toHaveBeenCalledWith(undefined);
  });
});

describe("AssigneePicker", () => {
  const props = { selected: null, onSelect: vi.fn() };

  it("offers people not yet on the requirement with their role, and picks one", async () => {
    q.useAssignablePeople.mockReturnValue({ people: [person("me", "Deepa Manager", "MANAGER"), person("r1", "Deepa Recruiter"), person("r2", "Deepa Second")], truncated: false, error: null });
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<AssigneePicker selected={null} onSelect={onSelect} assignedIds={new Set(["r2"])} />);
    expect(screen.queryByText("Deepa Second")).toBeNull();
    expect(screen.getByText("Deepa Manager (you)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Deepa Recruiter/ }));
    expect(onSelect).toHaveBeenCalledWith({ id: "r1", title: "Deepa Recruiter", detail: "Recruiter" });
  });

  it("shows a skeleton, not a hint, while loading", () => {
    q.useAssignablePeople.mockReturnValue({ people: undefined, truncated: false, error: null });
    render(<AssigneePicker {...props} assignedIds={new Set()} />);
    expect(screen.queryByText("No one left to assign.")).toBeNull();
  });

  it("shows the API's sentence when people cannot load", () => {
    q.useAssignablePeople.mockReturnValue({ people: undefined, truncated: false, error: new ApiError(403, ["You cannot assign people."]) });
    render(<AssigneePicker {...props} assignedIds={new Set()} />);
    expect(screen.getByText("You cannot assign people.")).toBeTruthy();
  });

  it("says no one is left when everyone is assigned", () => {
    q.useAssignablePeople.mockReturnValue({ people: [person("r1", "Deepa Recruiter")], truncated: false, error: null });
    render(<AssigneePicker {...props} assignedIds={new Set(["r1"])} />);
    expect(screen.getByText("No one left to assign.")).toBeTruthy();
  });

  it("asks to search when there are too many people to list", () => {
    q.useAssignablePeople.mockReturnValue({ people: [], truncated: true, error: null });
    render(<AssigneePicker {...props} assignedIds={new Set()} />);
    expect(screen.getByText("There are too many people to list. Search by name.")).toBeTruthy();
  });

  it("says nothing matches after a search", async () => {
    q.useAssignablePeople.mockReturnValue({ people: [], truncated: false, error: null });
    const user = userEvent.setup();
    render(<AssigneePicker {...props} assignedIds={new Set()} />);
    await user.type(screen.getByPlaceholderText("Search by name or email"), "zzz");
    expect(await screen.findByText("No one you can assign matches.")).toBeTruthy();
  });
});

describe("ClientFilter", () => {
  it("lists clients and picks one", async () => {
    q.useClientOptions.mockReturnValue({ data: { items: [clientRow("c1", "Deepa Textiles")], total: 1 } });
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ClientFilter value={undefined} onChange={onChange} />);
    expect(screen.queryByLabelText("Find client")).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "Filter by client" }));
    await user.click(screen.getByRole("option", { name: "Deepa Textiles" }));
    expect(onChange).toHaveBeenCalledWith("c1");
  });

  it("clears with All clients", async () => {
    q.useClientOptions.mockReturnValue({ data: { items: [clientRow("c1", "Deepa Textiles")], total: 1 } });
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ClientFilter value="c1" onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Filter by client" }));
    await user.click(screen.getByRole("option", { name: "All clients" }));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it("offers a search box when the caller has more clients than the page", () => {
    q.useClientOptions.mockReturnValue({ data: { items: [clientRow("c1", "Deepa Textiles")], total: 150 } });
    render(<ClientFilter value={undefined} onChange={vi.fn()} />);
    expect(screen.getByLabelText("Find client")).toBeTruthy();
  });

  it("names a client from the URL that is not on the page", () => {
    q.useClientOptions.mockReturnValue({ data: { items: [clientRow("c1", "Deepa Textiles")], total: 1 } });
    q.useClientName.mockImplementation((id: string | undefined) => ({ data: id === "c9" ? clientRow("c9", "Deepa Exports") : undefined, isError: false }));
    render(<ClientFilter value="c9" onChange={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Filter by client" }).textContent).toBe("Deepa Exports");
  });

  it("does not look a client up while the list loads", () => {
    q.useClientOptions.mockReturnValue({ data: undefined });
    render(<ClientFilter value="c1" onChange={vi.fn()} />);
    expect(q.useClientName).toHaveBeenCalledWith(undefined);
  });
});

describe("ClientPicker", () => {
  it("asks only for active clients, one small page", () => {
    q.useClientOptions.mockReturnValue({ data: { items: [] }, error: null, isPending: false });
    render(<ClientPicker selected={null} onSelect={vi.fn()} />);
    expect(q.useClientOptions).toHaveBeenCalledWith(true, "", { status: "ACTIVE", pageSize: 8 });
  });

  it("shows industry and city, falls back to Active client, and picks one", async () => {
    q.useClientOptions.mockReturnValue({
      data: { items: [clientRow("c1", "Deepa Textiles", "Retail", "Pune"), clientRow("c2", "Deepa Foods")] },
      error: null,
      isPending: false,
    });
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<ClientPicker selected={null} onSelect={onSelect} />);
    expect(screen.getByText("Retail · Pune")).toBeTruthy();
    expect(screen.getByText("Active client")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Deepa Textiles/ }));
    expect(onSelect).toHaveBeenCalledWith({ id: "c1", title: "Deepa Textiles", detail: "Retail · Pune" });
  });

  it("tells the user to add a client first when there are none", () => {
    q.useClientOptions.mockReturnValue({ data: { items: [] }, error: null, isPending: false });
    render(<ClientPicker selected={null} onSelect={vi.fn()} />);
    expect(screen.getByText("There are no active clients yet. Add a client first.")).toBeTruthy();
  });

  it("says no active client matches after a search", async () => {
    q.useClientOptions.mockReturnValue({ data: { items: [] }, error: null, isPending: false });
    const user = userEvent.setup();
    render(<ClientPicker selected={null} onSelect={vi.fn()} />);
    await user.type(screen.getByPlaceholderText("Search by name, city or code"), "zzz");
    expect(await screen.findByText("No active client matches.")).toBeTruthy();
  });

  it("shows the API's sentence when clients cannot load", () => {
    q.useClientOptions.mockReturnValue({ data: undefined, error: new ApiError(403, ["No access to clients."]), isPending: false });
    render(<ClientPicker selected={null} onSelect={vi.fn()} />);
    expect(screen.getByText("No access to clients.")).toBeTruthy();
  });
});
