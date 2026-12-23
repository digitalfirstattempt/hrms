// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  list: { data: undefined as unknown, error: null as unknown, isPending: false, refetch: vi.fn() },
  others: {} as Record<string, number>,
  archived: undefined as unknown,
  archivedAsked: {} as { entity?: string; page?: number; enabled?: boolean },
  archive: { mutate: vi.fn(), isPending: false },
  restore: { mutate: vi.fn(), isPending: false },
  reorder: { mutate: vi.fn(), isPending: false },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: (k: string) => mocks.params[k] ?? "", setParams: mocks.setParams }) }));
vi.mock("@/lib/custom-field-list", () => ({
  CUSTOM_FIELD_ENTITIES_IN_FORMS: ["CANDIDATE"],
  // The other kinds have no live fields unless a test says so.
  useCustomFields: (entity: string) => (entity === (mocks.params.entity ?? "CANDIDATE") || mocks.params.entity === "nope" ? mocks.list : { data: page([], mocks.others[entity] ?? 0) }),
  useArchivedCustomFields: (entity: string, n: number, enabled: boolean) => {
    mocks.archivedAsked = { entity, page: n, enabled };
    return { data: enabled ? mocks.archived : undefined, error: null, refetch: vi.fn() };
  },
}));
vi.mock("./custom-field-queries", () => ({
  useArchiveCustomField: () => mocks.archive,
  useRestoreCustomField: () => mocks.restore,
  useReorderCustomFields: () => mocks.reorder,
  useCreateCustomField: () => ({ mutate: vi.fn(), reset: vi.fn(), error: null, isPending: false }),
  useUpdateCustomField: () => ({ mutate: vi.fn(), reset: vi.fn(), error: null, isPending: false }),
}));

import { CustomFieldsSection } from "./custom-fields-section";

const f = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ id, label, type: "TEXT", options: [], hint: null, entity: "CANDIDATE", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false, ...extra });
const page = (items: unknown[], total = items.length) => ({ items, total, page: 1, pageSize: 30 });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.params = {};
  mocks.others = {};
  mocks.archived = page([]);
  mocks.list = { data: page([f("a", "Alpha"), f("b", "Beta"), f("c", "Gamma")]), error: null, isPending: false, refetch: vi.fn() };
});
afterEach(cleanup);

describe("CustomFieldsSection (settings, T-2424)", () => {
  it("defaults to candidates and shows the used counter and the sensitive-data hint", () => {
    render(<CustomFieldsSection />);
    expect(screen.getByText(/3\/30 fields used/)).toBeTruthy();
    expect(screen.getByText(/not for sensitive data/)).toBeTruthy();
    expect(mocks.archivedAsked).toMatchObject({ entity: "CANDIDATE", enabled: false });
  });

  it("offers only the kinds whose forms show their fields, so nobody adds a field that does nothing (T-2507)", () => {
    render(<CustomFieldsSection />);
    for (const name of ["Candidates", "Clients", "Jobs", "Vendors"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByRole("button", { name: "Add field" })).toBeTruthy();
    expect(screen.queryByText(/not shown in the/)).toBeNull();
  });

  it("keeps another kind that already has fields, with a note and without Add field", () => {
    mocks.others = { CLIENT: 2 };
    render(<CustomFieldsSection />);
    expect(screen.queryByRole("button", { name: "Jobs" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clients" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ entity: "CLIENT" });
    cleanup();
    mocks.params = { entity: "CLIENT" };
    render(<CustomFieldsSection />);
    expect(screen.getByRole("button", { name: "Clients" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("These fields are not shown in the client forms yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add field" })).toBeNull();
    expect(screen.getByRole("button", { name: "Archive Alpha" })).toBeTruthy();
  });

  it("falls back to candidates for an unknown entity", () => {
    mocks.params = { entity: "nope" };
    render(<CustomFieldsSection />);
    expect(mocks.archivedAsked.entity).toBe("CANDIDATE");
  });

  it("moves a field up and down through the reorder write, and disables the edges", () => {
    render(<CustomFieldsSection />);
    expect((screen.getByRole("button", { name: "Move Alpha up" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move Gamma down" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Move Beta up" }));
    expect(mocks.reorder.mutate.mock.calls[0][0]).toEqual({ entity: "CANDIDATE", ids: ["b", "a", "c"] });
    fireEvent.click(screen.getByRole("button", { name: "Move Beta down" }));
    expect(mocks.reorder.mutate.mock.calls[1][0]).toEqual({ entity: "CANDIDATE", ids: ["a", "c", "b"] });
  });

  it("disables Add field and says so at the cap", () => {
    mocks.list = { ...mocks.list, data: page([f("a", "Alpha")], 30) };
    render(<CustomFieldsSection />);
    expect((screen.getByRole("button", { name: /Add field/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/already have the most fields allowed/)).toBeTruthy();
  });

  it("shows the empty state, the loading state and the error", () => {
    mocks.list = { ...mocks.list, data: page([]) };
    const { unmount } = render(<CustomFieldsSection />);
    expect(screen.getByText("No custom fields")).toBeTruthy();
    unmount();
    mocks.list = { ...mocks.list, data: undefined, isPending: true };
    const second = render(<CustomFieldsSection />);
    expect(second.container.querySelector("[aria-busy='true']")).toBeTruthy();
    second.unmount();
    mocks.list = { ...mocks.list, data: undefined, isPending: false, error: new Error("boom") };
    render(<CustomFieldsSection />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("No custom fields")).toBeNull();
  });

  it("describes required, submit-required and hidden flags", () => {
    mocks.list = { ...mocks.list, data: page([f("a", "Alpha", { required: true, requiredAtSubmission: true, hiddenFromRoles: ["RECRUITER"] })]) };
    render(<CustomFieldsSection />);
    expect(screen.getByText(/Required · Required before submitting · Hidden from/)).toBeTruthy();
  });

  it("archives a field, and lists what the API says is archived with Restore (T-2424a)", () => {
    mocks.archived = page([f("z", "Old field")]);
    render(<CustomFieldsSection />);
    expect(screen.queryByText("Old field")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Archive Alpha" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(mocks.archive.mutate.mock.calls[0][0]).toBe("a");
    fireEvent.click(screen.getByLabelText("Show archived"));
    fireEvent.click(screen.getByRole("button", { name: "Restore Old field" }));
    expect(mocks.restore.mutate.mock.calls[0][0]).toBe("z");
  });

  it("says when nothing is archived, and pages a long archive", () => {
    render(<CustomFieldsSection />);
    fireEvent.click(screen.getByLabelText("Show archived"));
    expect(screen.getByText("No archived fields.")).toBeTruthy();
    cleanup();
    mocks.archived = { items: [f("z", "Old field")], total: 25, page: 1, pageSize: 20 };
    render(<CustomFieldsSection />);
    fireEvent.click(screen.getByLabelText("Show archived"));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.archivedAsked.page).toBe(2);
  });
});

describe("asked on application forms (T-2511)", () => {
  it("is named on the row of a switched-on field only", () => {
    mocks.list = { ...mocks.list, data: page([f("a", "Product", { askOnApplicationForms: true }), f("b", "Beta")]) };
    render(<CustomFieldsSection />);
    expect(screen.getAllByText(/Asked on application forms/)).toHaveLength(1);
  });
});
