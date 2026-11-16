// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SavedFilters } from "./saved-filters";

const hooks = vi.hoisted(() => ({ useSavedFilters: vi.fn(), useSaveFilter: vi.fn(), useDeleteSavedFilter: vi.fn() }));
vi.mock("./queries", () => hooks);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const save = vi.fn();
const remove = vi.fn();
const onApply = vi.fn();

type Current = { q?: string; status?: string; costCentre?: string; period?: "THIS_MONTH" | "LAST_30_DAYS" | null; people?: string[] };

function setup({ current = {} as Current, items = [] as unknown[], target = { kind: "CLIENT" } as { kind: "CLIENT" } | { tab: "DROPOUTS" | "WORKLOAD" | "COMPARE" } } = {}) {
  hooks.useSavedFilters.mockReturnValue({ data: { items }, error: null });
  hooks.useSaveFilter.mockReturnValue({ mutate: save, isPending: false, error: null });
  hooks.useDeleteSavedFilter.mockReturnValue({ mutate: remove, isPending: false });
  render(<SavedFilters target={target} current={current} onApply={onApply} />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  save.mockReset();
  remove.mockReset();
  onApply.mockReset();
});
afterEach(cleanup);

describe("SavedFilters (T-1909)", () => {
  it("keeps Save off until a filter is set", () => {
    setup();
    expect((screen.getByRole("button", { name: /Save filters/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves the filters on screen under a name, never the dates", async () => {
    const user = setup({ current: { q: "Deepa", status: "ACTIVE" } });
    await user.click(screen.getByRole("button", { name: /Save filters/ }));
    await user.type(screen.getByLabelText("Saved filter name"), "Active Deepa");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mock.calls[0]?.[0]).toEqual({ kind: "CLIENT", name: "Active Deepa", q: "Deepa", status: "ACTIVE", costCentre: null, period: null, people: [] });
  });

  it("applies a saved set when it is picked", async () => {
    const items = [{ id: "f1", kind: "CLIENT", name: "Mine", q: "x", status: null, costCentre: null, createdAt: "2026-11-01T00:00:00Z" }];
    const user = setup({ items });
    await user.click(screen.getByRole("combobox", { name: "Saved filters" }));
    await user.click(screen.getByRole("option", { name: "Mine" }));
    expect(onApply).toHaveBeenCalledWith(items[0]);
    expect(screen.getByRole("button", { name: "Delete saved filter" })).toBeTruthy();
  });

  it("keeps a relative period by name when the dates match one, and not when the box is cleared (T-1923)", async () => {
    const user = setup({ target: { tab: "DROPOUTS" }, current: { period: "LAST_30_DAYS" } });
    await user.click(screen.getByRole("button", { name: /Save filters/ }));
    await user.type(screen.getByLabelText("Saved filter name"), "Recent");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mock.calls[0]?.[0]).toMatchObject({ tab: "DROPOUTS", name: "Recent", period: "LAST_30_DAYS" });
    expect(save.mock.calls[0]?.[0]).not.toHaveProperty("kind");

    save.mockReset();
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mock.calls[0]?.[0]).toMatchObject({ period: null });
  });

  it("saves the ticked recruiters of a compare set", async () => {
    const user = setup({ target: { tab: "COMPARE" }, current: { period: "THIS_MONTH", people: ["a", "b"] } });
    await user.click(screen.getByRole("button", { name: /Save filters/ }));
    await user.type(screen.getByLabelText("Saved filter name"), "Pair");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mock.calls[0]?.[0]).toMatchObject({ tab: "COMPARE", period: "THIS_MONTH", people: ["a", "b"] });
  });
});
