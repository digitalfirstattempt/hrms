// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";

const mocks = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  list: { data: undefined as unknown, error: null as unknown, isPending: false, refetch: vi.fn() },
  entityAsked: "",
  archive: { mutate: vi.fn(), isPending: false },
  restore: { mutate: vi.fn(), isPending: false },
  reorder: { mutate: vi.fn(), isPending: false },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: (k: string) => mocks.params[k] ?? "", setParams: mocks.setParams }) }));
vi.mock("@/lib/custom-field-list", () => ({
  useCustomFields: (entity: string) => {
    mocks.entityAsked = entity;
    return mocks.list;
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

const f = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ id, label, type: "TEXT", options: [], hint: null, entity: "CANDIDATE", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, ...extra });
const page = (items: unknown[], total = items.length) => ({ items, total, page: 1, pageSize: 30 });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.params = {};
  mocks.list = { data: page([f("a", "Alpha"), f("b", "Beta"), f("c", "Gamma")]), error: null, isPending: false, refetch: vi.fn() };
});
afterEach(cleanup);

describe("CustomFieldsSection (settings, T-2424)", () => {
  it("defaults to candidates and shows the used counter and the sensitive-data hint", () => {
    render(<CustomFieldsSection />);
    expect(mocks.entityAsked).toBe("CANDIDATE");
    expect(screen.getByText(/3\/30 fields used/)).toBeTruthy();
    expect(screen.getByText(/not for sensitive data/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Candidates" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("reads the entity from the URL and switches it", () => {
    mocks.params = { entity: "CLIENT" };
    render(<CustomFieldsSection />);
    expect(mocks.entityAsked).toBe("CLIENT");
    expect(screen.getByRole("button", { name: "Clients" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Jobs" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ entity: "REQUIREMENT" });
  });

  it("falls back to candidates for an unknown entity", () => {
    mocks.params = { entity: "nope" };
    render(<CustomFieldsSection />);
    expect(mocks.entityAsked).toBe("CANDIDATE");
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

  it("archives a field, then lists it under Show archived with Restore", () => {
    mocks.archive.mutate.mockImplementation((_id: string, opts: { onSuccess: () => void }) => opts.onSuccess());
    mocks.restore.mutate.mockImplementation((_id: string, opts: { onSuccess: () => void }) => opts.onSuccess());
    render(<CustomFieldsSection />);
    fireEvent.click(screen.getByLabelText("Show archived"));
    expect(screen.getByText(/Nothing archived yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Archive Alpha" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(mocks.archive.mutate.mock.calls[0][0]).toBe("a");
    fireEvent.click(screen.getByRole("button", { name: "Restore Alpha" }));
    expect(mocks.restore.mutate.mock.calls[0][0]).toBe("a");
    expect(screen.queryByRole("button", { name: "Restore Alpha" })).toBeNull();
  });
});
