// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SavedBuilderReports } from "./saved-builder-reports";

const hooks = vi.hoisted(() => ({ useSavedBuilderReports: vi.fn(), useSaveBuilderReport: vi.fn(), useDeleteSavedBuilderReport: vi.fn() }));
vi.mock("./queries", () => hooks);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const save = vi.fn();
const remove = vi.fn();
const onOpen = vi.fn();
const onSchedule = vi.fn();

const current = { dataset: "SUBMISSIONS" as const, columns: ["candidate", "stage"], q: "Deepa", filter: "SELECTED", period: "LAST_30_DAYS" as const };

function setup(items: unknown[] = []) {
  hooks.useSavedBuilderReports.mockReturnValue({ data: { items }, error: null });
  hooks.useSaveBuilderReport.mockReturnValue({ mutate: save, isPending: false, error: null });
  hooks.useDeleteSavedBuilderReport.mockReturnValue({ mutate: remove, isPending: false });
  render(<SavedBuilderReports current={current} onOpen={onOpen} onSchedule={onSchedule} />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  save.mockReset();
  remove.mockReset();
  onOpen.mockReset();
  onSchedule.mockReset();
});
afterEach(cleanup);

describe("SavedBuilderReports (T-2300)", () => {
  it("saves the report on screen under a name with its relative period, never the dates", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Save report/ }));
    await user.type(screen.getByLabelText("Saved report name"), "Selected people");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mock.calls[0]?.[0]).toEqual({ dataset: "SUBMISSIONS", name: "Selected people", columns: ["candidate", "stage"], q: "Deepa", filter: "SELECTED", period: "LAST_30_DAYS" });
  });

  it("drops the period when the box is cleared", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Save report/ }));
    await user.type(screen.getByLabelText("Saved report name"), "Plain");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mock.calls[0]?.[0]).toMatchObject({ period: null });
  });

  it("opens a saved report when picked and offers schedule and delete", async () => {
    const items = [{ id: "r1", dataset: "INVOICES", name: "Owed", columns: ["number"], q: null, filter: null, period: null, createdAt: "2026-11-01T00:00:00Z" }];
    const user = setup(items);
    await user.click(screen.getByRole("combobox", { name: "Saved reports" }));
    await user.click(screen.getByRole("option", { name: /Owed/ }));
    expect(onOpen).toHaveBeenCalledWith(items[0]);
    await user.click(screen.getByRole("button", { name: /Schedule by email/ }));
    expect(onSchedule).toHaveBeenCalledWith("r1");
    expect(screen.getByRole("button", { name: "Delete saved report" })).toBeTruthy();
  });
});
