// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { VacancyInventory } from "./vacancy-inventory";

const queries = vi.hoisted(() => ({ useVacancyInventory: vi.fn() }));
vi.mock("./queries", () => queries);

const inventory = (items: unknown[], over: Record<string, unknown> = {}) => ({
  totals: { openings: 12, jobs: 4, open: 5, filled: 3, onHold: 2, cancelled: 2 },
  items,
  total: items.length,
  page: 1,
  pageSize: 10,
  ...over,
});
const client = (id: string, name: string) => ({ client: { id, name }, openings: 6, open: 3, filled: 1, onHold: 1, cancelled: 1 });

beforeEach(() => queries.useVacancyInventory.mockReset());
afterEach(cleanup);

describe("Vacancy inventory", () => {
  it("shows the API's message when it cannot load", () => {
    queries.useVacancyInventory.mockReturnValue({ data: undefined, error: new ApiError(500, ["Inventory is down."]), isFetching: false });
    render(<VacancyInventory />);
    expect(screen.getByText("Inventory is down.")).toBeTruthy();
  });

  it("shows No access when the role may not see it", () => {
    queries.useVacancyInventory.mockReturnValue({ data: undefined, error: new ApiError(403, ["Forbidden"]), isFetching: false });
    render(<VacancyInventory />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("shows tiles loading before the totals arrive and no by-client table", async () => {
    queries.useVacancyInventory.mockReturnValue({ data: undefined, error: null, isFetching: true });
    render(<VacancyInventory />);
    expect(screen.getByText("Open vacancies")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /By client/ }));
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows the totals per state and a summary line", () => {
    queries.useVacancyInventory.mockReturnValue({ data: inventory([]), error: null, isFetching: false });
    render(<VacancyInventory />);
    expect(screen.getByText("Open vacancies").parentElement?.textContent).toContain("5");
    expect(screen.getByText("Filled vacancies").parentElement?.textContent).toContain("3");
    expect(screen.getByText("On hold vacancies").parentElement?.textContent).toContain("2");
    expect(screen.getByText("Cancelled vacancies").parentElement?.textContent).toContain("2");
    expect(screen.getByText(/12 openings across 4 requirements/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("says there is nothing to show when the breakdown is empty", async () => {
    queries.useVacancyInventory.mockReturnValue({ data: inventory([]), error: null, isFetching: false });
    render(<VacancyInventory />);
    await userEvent.setup().click(screen.getByRole("button", { name: /By client/ }));
    expect(screen.getByText("No vacancies to show yet.")).toBeTruthy();
  });

  it("opens and closes the per-client breakdown, and pages it", async () => {
    queries.useVacancyInventory.mockReturnValue({
      data: inventory([client("c1", "Deepa Corp"), client("c2", "Deepa Ltd")], { total: 25 }),
      error: null,
      isFetching: false,
    });
    render(<VacancyInventory />);
    const user = userEvent.setup();
    const toggle = screen.getByRole("button", { name: /By client/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const row = screen.getByRole("row", { name: /Deepa Corp/ });
    expect(within(row).getAllByRole("cell").map((c) => c.textContent)).toEqual(["Deepa Corp", "6", "3", "1", "1", "1"]);
    expect(screen.getByRole("row", { name: /Deepa Ltd/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useVacancyInventory).toHaveBeenLastCalledWith(2);
    await user.click(toggle);
    expect(screen.queryByRole("table")).toBeNull();
  });
});
