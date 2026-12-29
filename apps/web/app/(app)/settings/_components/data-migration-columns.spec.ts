import { DATA_MIGRATION_ENTITIES, DATA_MIGRATION_FIELDS, suggestMapping } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { migrationTemplateHeaders, suggestCustomMapping } from "./data-migration-columns";

const CUSTOM = [
  { id: "f1", label: "Region" },
  { id: "f2", label: "Status (local)" },
];

describe("migrationTemplateHeaders", () => {
  it("drops the note of a standard field, keeps a custom name whole and puts the custom fields last", () => {
    expect(migrationTemplateHeaders([{ label: "Client name" }, { label: "Status (active, on hold, closed)" }], CUSTOM)).toEqual(["Client name", "Status", "Region", "Status (local)"]);
  });

  it.each(DATA_MIGRATION_ENTITIES)("%s: a filled template maps every field by itself", (entity) => {
    const fields = DATA_MIGRATION_FIELDS[entity];
    const headers = migrationTemplateHeaders(fields, []);
    expect(suggestMapping(fields, headers)).toEqual(Object.fromEntries(fields.map((field, i) => [field.key, headers[i]])));
  });
});

describe("suggestCustomMapping", () => {
  it("takes the header with the field's name, case and outer spaces aside", () => {
    expect(suggestCustomMapping(CUSTOM, ["Id", " REGION "], { externalId: "Id" })).toEqual({ f1: " REGION " });
  });

  it("leaves a header a standard field uses, and one that only looks alike", () => {
    expect(suggestCustomMapping(CUSTOM, ["Region", "Regions"], { state: "Region" })).toEqual({});
  });

  it("gives one header to one field, and is empty with no fields or headers", () => {
    expect(suggestCustomMapping([...CUSTOM, { id: "f3", label: "region" }], ["Region"], {})).toEqual({ f1: "Region" });
    expect(suggestCustomMapping([], ["Region"], {})).toEqual({});
    expect(suggestCustomMapping(CUSTOM, [], {})).toEqual({});
  });
});
