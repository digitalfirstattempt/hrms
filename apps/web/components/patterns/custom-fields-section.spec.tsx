// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ data: undefined as unknown, entity: "" }));
vi.mock("@/lib/custom-field-list", () => ({
  useCustomFields: (entity: string) => {
    mocks.entity = entity;
    return { data: mocks.data };
  },
}));

import { CustomFieldsDetail } from "./custom-fields-detail";
import { CustomFieldsSection } from "./custom-fields-section";

afterEach(() => {
  cleanup();
  mocks.data = undefined;
});

const field = (id: string, label: string, type: string, options: string[] = []) => ({ id, label, type, options, hint: null, entity: "CLIENT", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false });

describe("CustomFieldsSection", () => {
  it("renders nothing while loading", () => {
    const { container } = render(<CustomFieldsSection entity="CLIENT" values={{}} errors={{}} onChange={vi.fn()} />);
    expect(container.firstChild).toBeNull();
    expect(mocks.entity).toBe("CLIENT");
  });

  it("renders nothing when there are no fields", () => {
    mocks.data = { items: [] };
    const { container } = render(<CustomFieldsSection entity="VENDOR" values={{}} errors={{}} onChange={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders an input per field with its value, error and change", () => {
    mocks.data = { items: [field("a", "Region", "TEXT")] };
    const onChange = vi.fn();
    render(<CustomFieldsSection entity="CLIENT" values={{ a: "North" }} errors={{ a: "Bad region" }} onChange={onChange} />);
    const input = screen.getByLabelText("Region") as HTMLInputElement;
    expect(input.value).toBe("North");
    expect(screen.getByText("Bad region")).toBeTruthy();
    fireEvent.change(input, { target: { value: "South" } });
    expect(onChange).toHaveBeenCalledWith("a", "South");
  });
});

describe("CustomFieldsSection required mark (T-2425a)", () => {
  it.each([
    ["VENDOR", "Region*"],
    ["CANDIDATE", "Region"],
  ] as const)("%s shows %s", (entity, text) => {
    mocks.data = { items: [{ ...field("a", "Region", "TEXT"), required: true }] };
    render(<CustomFieldsSection entity={entity} values={{}} errors={{}} onChange={vi.fn()} />);
    expect(screen.getByText("Region").textContent).toBe(text);
  });
});

describe("CustomFieldsDetail", () => {
  it("renders nothing while loading", () => {
    const { container } = render(<CustomFieldsDetail entity="CLIENT" values={{ a: "x" }} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when every value is empty or there are no values", () => {
    mocks.data = { items: [field("a", "Region", "TEXT")] };
    const { container, rerender } = render(<CustomFieldsDetail entity="CLIENT" values={{}} />);
    expect(container.firstChild).toBeNull();
    rerender(<CustomFieldsDetail entity="CLIENT" values={undefined} />);
    expect(container.firstChild).toBeNull();
    rerender(<CustomFieldsDetail entity="CLIENT" values={{ a: "" }} />);
    expect(container.firstChild).toBeNull();
  });

  it("prints label and value rows, hides empty ones and formats yes or no and lists", () => {
    mocks.data = { items: [field("a", "Region", "TEXT"), field("b", "Key account", "BOOLEAN"), field("c", "Tags", "MULTISELECT", ["x", "y"]), field("d", "Notes", "TEXT"), field("e", "Empty list", "MULTISELECT", ["x"])] };
    render(<CustomFieldsDetail entity="CLIENT" values={{ a: "North", b: false, c: ["x", "y"], e: [] }} />);
    expect(screen.getByText("Region")).toBeTruthy();
    expect(screen.getByText("North")).toBeTruthy();
    expect(screen.getByText("No")).toBeTruthy();
    expect(screen.getByText("x, y")).toBeTruthy();
    expect(screen.queryByText("Notes")).toBeNull();
    expect(screen.queryByText("Empty list")).toBeNull();
  });

  it("prints its title over the rows, and no title when no row is left (T-2426)", () => {
    mocks.data = { items: [field("a", "Region", "TEXT")] };
    const { container, rerender } = render(<CustomFieldsDetail entity="REQUIREMENT" values={{ a: "North" }} title="Additional details" />);
    expect(screen.getByRole("heading", { name: "Additional details" })).toBeTruthy();
    expect(screen.getByText("North")).toBeTruthy();
    rerender(<CustomFieldsDetail entity="REQUIREMENT" values={{}} title="Additional details" />);
    expect(container.firstChild).toBeNull();
  });

  it("ignores a value whose field is not live", () => {
    mocks.data = { items: [field("a", "Region", "TEXT")] };
    const { container } = render(<CustomFieldsDetail entity="CLIENT" values={{ gone: "old" }} />);
    expect(container.firstChild).toBeNull();
  });
});
