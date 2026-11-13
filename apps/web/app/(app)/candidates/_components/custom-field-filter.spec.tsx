// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CandidateField } from "@/lib/candidate-fields";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CustomFieldFilter, customFieldQuery } from "./custom-field-filter";

const fieldsHook = vi.hoisted(() => ({ useCandidateFields: vi.fn() }));
vi.mock("@/lib/candidate-fields", () => fieldsHook);

const field = (id: string, type: CandidateField["type"], label: string, options: string[] = []): CandidateField => ({
  id,
  label,
  type,
  options,
  hint: null,
  hiddenFromRoles: [],
  requiredAtSubmission: false,
});
const FIELDS = [
  field("t", "TEXT", "Languages"),
  field("n", "NUMBER", "Vehicles"),
  field("d", "DATE", "Available from"),
  field("b", "BOOLEAN", "Has laptop"),
  field("s", "SELECT", "Shift", ["Day", "Night"]),
];

function setup(query: string, fields: CandidateField[] | null = FIELDS) {
  fieldsHook.useCandidateFields.mockReturnValue({ data: fields ? { items: fields } : undefined });
  const setParams = vi.fn();
  const view = render(<CustomFieldFilter params={new URLSearchParams(query)} setParams={setParams} />);
  return { setParams, view, user: userEvent.setup() };
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("customFieldQuery", () => {
  it("keeps the filter and the sort while they name live fields", () => {
    expect(customFieldQuery(FIELDS, new URLSearchParams("field=s&fieldValue=Day&sort=n&dir=desc"))).toEqual({
      customField: "s",
      customValue: "Day",
      sortField: "n",
      sortDir: "desc",
    });
  });

  it("sorts ascending unless the direction is desc", () => {
    expect(customFieldQuery(FIELDS, new URLSearchParams("sort=n")).sortDir).toBe("asc");
    expect(customFieldQuery(FIELDS, new URLSearchParams("sort=n&dir=sideways")).sortDir).toBe("asc");
  });

  it("drops a filter without a value and a field that is archived or unknown", () => {
    expect(customFieldQuery(FIELDS, new URLSearchParams("field=s"))).toEqual({ customField: undefined, customValue: undefined, sortField: undefined, sortDir: undefined });
    expect(customFieldQuery(FIELDS, new URLSearchParams("field=gone&fieldValue=x&sort=gone&dir=desc"))).toEqual({
      customField: undefined,
      customValue: undefined,
      sortField: undefined,
      sortDir: undefined,
    });
  });

  it("drops everything while the fields have not loaded", () => {
    expect(customFieldQuery(undefined, new URLSearchParams("field=s&fieldValue=Day&sort=n")).customField).toBeUndefined();
  });
});

describe("CustomFieldFilter", () => {
  it("renders nothing until the Owner has defined a field", () => {
    setup("", []);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("renders nothing while the fields load", () => {
    setup("", null);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("starts with no filter and the newest-first sort, and no value or direction controls", () => {
    setup("");
    expect(screen.getByRole("combobox", { name: "Filter by custom field" }).textContent).toBe("No custom field filter");
    expect(screen.getByRole("combobox", { name: "Sort by custom field" }).textContent).toBe("Newest first");
    expect(screen.queryByRole("combobox", { name: "Sort direction" })).toBeNull();
    expect(screen.queryByLabelText(/ value$/)).toBeNull();
  });

  it("picks a field to filter by and resets its value and the page", async () => {
    const { setParams, user } = setup("");
    await user.click(screen.getByRole("combobox", { name: "Filter by custom field" }));
    await user.click(screen.getByRole("option", { name: "Shift" }));
    expect(setParams).toHaveBeenCalledWith({ field: "s", fieldValue: null, page: null });
  });

  it("removes the field filter with the none choice", async () => {
    const { setParams, user } = setup("field=s&fieldValue=Day");
    await user.click(screen.getByRole("combobox", { name: "Filter by custom field" }));
    await user.click(screen.getByRole("option", { name: "No custom field filter" }));
    expect(setParams).toHaveBeenCalledWith({ field: null, fieldValue: null, page: null });
  });

  it("filters a choice field by one of its options and clears it again", async () => {
    const { setParams, user } = setup("field=s&fieldValue=Day");
    const value = screen.getByRole("combobox", { name: "Shift value" });
    expect(value.textContent).toBe("Day");
    await user.click(value);
    await user.click(screen.getByRole("option", { name: "Night" }));
    expect(setParams).toHaveBeenCalledWith({ fieldValue: "Night", page: null });
    await user.click(screen.getByRole("combobox", { name: "Shift value" }));
    await user.click(screen.getByRole("option", { name: "Choose a value" }));
    expect(setParams).toHaveBeenCalledWith({ fieldValue: null, page: null });
  });

  it("filters a yes or no field with true or false", async () => {
    const { setParams, user } = setup("field=b");
    expect(screen.getByRole("combobox", { name: "Has laptop value" }).textContent).toBe("Choose a value");
    await user.click(screen.getByRole("combobox", { name: "Has laptop value" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a value", "Yes", "No"]);
    await user.click(screen.getByRole("option", { name: "No" }));
    expect(setParams).toHaveBeenCalledWith({ fieldValue: "false", page: null });
  });

  it("applies typed text when the box loses focus, trimmed", async () => {
    const { setParams, user } = setup("field=t");
    const input = screen.getByRole("textbox", { name: "Languages value" }) as HTMLInputElement;
    expect(input.placeholder).toBe("Contains…");
    await user.type(input, "  Hindi ");
    await user.tab();
    expect(setParams).toHaveBeenCalledWith({ fieldValue: "Hindi", page: null });
  });

  it("applies typed text on Enter without submitting the search form", async () => {
    const { setParams, user } = setup("field=t");
    await user.type(screen.getByRole("textbox", { name: "Languages value" }), "Marathi{Enter}");
    expect(setParams).toHaveBeenCalledWith({ fieldValue: "Marathi", page: null });
  });

  it("clears the value when the text is emptied", async () => {
    const { setParams, user } = setup("field=t&fieldValue=Hindi");
    const input = screen.getByRole("textbox", { name: "Languages value" }) as HTMLInputElement;
    expect(input.value).toBe("Hindi");
    await user.clear(input);
    await user.tab();
    expect(setParams).toHaveBeenCalledWith({ fieldValue: null, page: null });
  });

  it("does nothing when the text did not change", async () => {
    const { setParams, user } = setup("field=t&fieldValue=Hindi");
    await user.click(screen.getByRole("textbox", { name: "Languages value" }));
    await user.tab();
    expect(setParams).not.toHaveBeenCalled();
  });

  it("ignores other keys in the value box", () => {
    const { setParams } = setup("field=t");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Languages value" }), { key: "a" });
    expect(setParams).not.toHaveBeenCalled();
  });

  it("uses a number input for a number field and a date input for a date field", () => {
    setup("field=n");
    expect((screen.getByLabelText("Vehicles value") as HTMLInputElement).type).toBe("number");
    cleanup();
    setup("field=d");
    const date = screen.getByLabelText("Available from value") as HTMLInputElement;
    expect(date.type).toBe("date");
    expect(date.placeholder).toBe("");
  });

  it("sorts by a field and then offers a direction", async () => {
    const { setParams, user } = setup("");
    await user.click(screen.getByRole("combobox", { name: "Sort by custom field" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toContain("Sort by Vehicles");
    await user.click(screen.getByRole("option", { name: "Sort by Vehicles" }));
    expect(setParams).toHaveBeenCalledWith({ sort: "n", dir: null, page: null });
  });

  it("goes back to newest first with the none sort choice", async () => {
    const { setParams, user } = setup("sort=n");
    await user.click(screen.getByRole("combobox", { name: "Sort by custom field" }));
    await user.click(screen.getByRole("option", { name: "Newest first" }));
    expect(setParams).toHaveBeenCalledWith({ sort: null, dir: null, page: null });
  });

  it("switches the sort direction, keeping ascending out of the URL", async () => {
    const { setParams, user } = setup("sort=n");
    const direction = screen.getByRole("combobox", { name: "Sort direction" });
    expect(direction.textContent).toBe("Ascending");
    await user.click(direction);
    await user.click(screen.getByRole("option", { name: "Descending" }));
    expect(setParams).toHaveBeenCalledWith({ dir: "desc", page: null });
  });

  it("shows descending and can go back to ascending", async () => {
    const { setParams, user } = setup("sort=n&dir=desc");
    const direction = screen.getByRole("combobox", { name: "Sort direction" });
    expect(direction.textContent).toBe("Descending");
    await user.click(direction);
    await user.click(screen.getByRole("option", { name: "Ascending" }));
    expect(setParams).toHaveBeenCalledWith({ dir: null, page: null });
  });
});
