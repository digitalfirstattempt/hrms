// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomField } from "@/lib/custom-field-list";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CustomValueFilter, customFilterQuery } from "./custom-value-filter";

const field = (id: string, type: string, options: string[] = []) => ({ id, label: `Field ${id}`, type, options }) as unknown as CustomField;
const params = (query = "") => new URLSearchParams(query);
const setParams = vi.fn();
const show = (fields: CustomField[], query = "") => render(<CustomValueFilter fields={fields} params={params(query)} setParams={setParams} />);

beforeEach(() => {
  installDomPolyfills();
  setParams.mockReset();
});
afterEach(cleanup);

describe("customFilterQuery", () => {
  const fields = [field("a", "TEXT")];
  it("reads a live field with a value", () => {
    expect(customFilterQuery(fields, params("field=a&fieldValue=x"))).toEqual({ customField: "a", customValue: "x" });
  });
  it.each(["", "field=a", "field=a&fieldValue=", "fieldValue=x", "field=gone&fieldValue=x"])("is empty for '%s'", (query) => {
    expect(customFilterQuery(fields, params(query))).toEqual({});
  });
  it("is empty while the fields load", () => {
    expect(customFilterQuery(undefined, params("field=a&fieldValue=x"))).toEqual({});
  });
});

describe("CustomValueFilter", () => {
  it("renders nothing without fields", () => {
    expect(show([]).container.firstChild).toBeNull();
  });

  it("choosing a field drops the old value and the page; choosing none drops both", async () => {
    const user = userEvent.setup();
    show([field("a", "TEXT"), field("b", "DATE")], "field=a&fieldValue=x");
    await user.click(screen.getByRole("combobox", { name: "Filter by custom field" }));
    await user.click(screen.getByRole("option", { name: "Field b" }));
    expect(setParams).toHaveBeenLastCalledWith({ field: "b", fieldValue: null, page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by custom field" }));
    await user.click(screen.getByRole("option", { name: "No custom field filter" }));
    expect(setParams).toHaveBeenLastCalledWith({ field: null, fieldValue: null, page: null });
  });

  it.each([
    ["SELECT", ["Remote"], "Remote", "Remote"],
    ["MULTISELECT", ["A", "B"], "B", "B"],
    ["BOOLEAN", [], "No", "false"],
  ])("%s offers its choices", async (type, options, label, value) => {
    const user = userEvent.setup();
    show([field("a", type, options)], "field=a");
    await user.click(screen.getByRole("combobox", { name: "Field a value" }));
    await user.click(screen.getByRole("option", { name: label }));
    expect(setParams).toHaveBeenCalledWith({ fieldValue: value, page: null });
  });

  it.each([
    ["TEXT", "text", "Contains…"],
    ["TEXTAREA", "text", "Contains…"],
    ["URL", "text", "Contains…"],
    ["PHONE", "text", "Contains…"],
    ["EMAIL", "text", ""],
    ["NUMBER", "number", ""],
    ["DATE", "date", ""],
  ])("%s takes typed text", (type, inputType, placeholder) => {
    show([field("a", type)], "field=a");
    const input = screen.getByLabelText("Field a value") as HTMLInputElement;
    expect(input.type).toBe(inputType);
    expect(input.placeholder).toBe(placeholder);
  });

  it("applies typed text on blur, trimmed, and not when unchanged; empty clears", () => {
    show([field("a", "TEXT")], "field=a&fieldValue=x");
    const input = screen.getByLabelText("Field a value");
    fireEvent.blur(input);
    expect(setParams).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: " Pune " } });
    fireEvent.blur(input);
    expect(setParams).toHaveBeenLastCalledWith({ fieldValue: "Pune", page: null });
    fireEvent.change(input, { target: { value: " " } });
    fireEvent.blur(input);
    expect(setParams).toHaveBeenLastCalledWith({ fieldValue: null, page: null });
  });
});
