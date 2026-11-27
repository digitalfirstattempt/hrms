// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FiltersPopover, activeFilterCount, clearFilterParams, filtersLabel } from "./filters-popover";

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));

beforeAll(() => {
  // Radix measures the popover with ResizeObserver, which jsdom lacks.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  mobile.value = false;
});

function setup(active: number) {
  const onClearAll = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <FiltersPopover active={active} onClearAll={onClearAll} onOpenChange={onOpenChange}>
      <label>
        Location <input name="location" />
      </label>
      <span>Notice choice</span>
    </FiltersPopover>,
  );
  return { onClearAll, onOpenChange, user: userEvent.setup() };
}

describe("activeFilterCount", () => {
  it("is 0 for no values and for only unset ones", () => {
    expect(activeFilterCount([])).toBe(0);
    expect(activeFilterCount([undefined, null, "", false])).toBe(0);
  });

  it("counts set values, a 0 included, and a true flag", () => {
    expect(activeFilterCount(["Pune", 0, "id-1", true, undefined])).toBe(4);
  });
});

describe("clearFilterParams", () => {
  it("removes each named key and goes back to page 1", () => {
    expect(clearFilterParams(["client", "approval"])).toEqual({ client: null, approval: null, page: null });
  });

  it("with no keys only resets the page", () => {
    expect(clearFilterParams([])).toEqual({ page: null });
  });
});

describe("filtersLabel", () => {
  it("is plain at 0 and shows the count from 1", () => {
    expect(filtersLabel(0)).toBe("Filters");
    expect(filtersLabel(1)).toBe("Filters · 1");
    expect(filtersLabel(12)).toBe("Filters · 12");
  });
});

describe("FiltersPopover", () => {
  it("shows the active count on the button and keeps the filters closed", () => {
    setup(3);
    expect(screen.getByRole("button", { name: "Filters · 3" })).toBeTruthy();
    expect(screen.queryByText("Notice choice")).toBeNull();
  });

  it("shows a plain Filters button when none is set", () => {
    setup(0);
    expect(screen.getByRole("button", { name: "Filters" })).toBeTruthy();
  });

  it("opens a panel with the passed filters and tells the page", async () => {
    const { onOpenChange, user } = setup(1);
    await user.click(screen.getByRole("button", { name: "Filters · 1" }));
    expect(screen.getByLabelText("Location")).toBeTruthy();
    expect(screen.getByText("Notice choice")).toBeTruthy();
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it("calls Clear all once and keeps the panel open", async () => {
    const { onClearAll, user } = setup(2);
    await user.click(screen.getByRole("button", { name: "Filters · 2" }));
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Notice choice")).toBeTruthy();
  });

  it("empties a typed box that was never saved when Clear all is clicked", async () => {
    const { user } = setup(1);
    await user.click(screen.getByRole("button", { name: "Filters · 1" }));
    await user.type(screen.getByRole("textbox", { name: "Location" }), "Pune");
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    expect((screen.getByRole("textbox", { name: "Location" }) as HTMLInputElement).value).toBe("");
  });

  it("disables Clear all while no filter is set", async () => {
    const { onClearAll, user } = setup(0);
    await user.click(screen.getByRole("button", { name: "Filters" }));
    const clear = screen.getByRole("button", { name: "Clear all" }) as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
    await user.click(clear);
    expect(onClearAll).not.toHaveBeenCalled();
  });

  it("tells the page before it closes on Escape", async () => {
    const { onOpenChange, user } = setup(1);
    await user.click(screen.getByRole("button", { name: "Filters · 1" }));
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText("Notice choice")).toBeNull();
  });

  it("opens as a sheet titled Filters on a phone", async () => {
    mobile.value = true;
    const { onClearAll, user } = setup(2);
    await user.click(screen.getByRole("button", { name: "Filters · 2" }));
    expect(screen.getByRole("dialog", { name: "Filters" })).toBeTruthy();
    expect(screen.getByText("Notice choice")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });
});
