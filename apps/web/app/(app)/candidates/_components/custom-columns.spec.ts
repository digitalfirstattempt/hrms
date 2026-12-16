import { describe, expect, it } from "vitest";
import { customColumnText, LIST_CUSTOM_COLUMNS_MAX, listCustomColumns } from "./custom-columns";
import type { CustomFieldDef } from "@/lib/custom-fields";

const field = (id: string, type: CustomFieldDef["type"] = "TEXT"): CustomFieldDef => ({ id, label: id, type, options: [], hint: null }) as CustomFieldDef;

describe("listCustomColumns", () => {
  it("shows nothing while the fields have not loaded or none exist", () => {
    expect(listCustomColumns(undefined)).toEqual([]);
    expect(listCustomColumns([])).toEqual([]);
  });

  it("keeps the set order and stops at the cap", () => {
    const fields = ["product", "b", "c", "d", "e"].map((id) => field(id));
    expect(listCustomColumns(fields).map((f) => f.id)).toEqual(["product", "b", "c"]);
    expect(LIST_CUSTOM_COLUMNS_MAX).toBe(3);
  });

  it("shows one field when only one exists", () => {
    expect(listCustomColumns([field("product")]).map((f) => f.id)).toEqual(["product"]);
  });
});

describe("customColumnText", () => {
  it("prints the stored value", () => {
    expect(customColumnText(field("product"), { product: "Home loans" })).toBe("Home loans");
  });

  it("prints a multi-select as a list and a yes/no field as Yes or No", () => {
    expect(customColumnText(field("p", "MULTISELECT"), { p: ["Cards", "Loans"] })).toBe("Cards, Loans");
    expect(customColumnText(field("b", "BOOLEAN"), { b: false })).toBe("No");
  });

  it("is null for a missing value, an empty list or no values at all", () => {
    expect(customColumnText(field("product"), {})).toBeNull();
    expect(customColumnText(field("p", "MULTISELECT"), { p: [] })).toBeNull();
    expect(customColumnText(field("product"), undefined)).toBeNull();
  });
});
