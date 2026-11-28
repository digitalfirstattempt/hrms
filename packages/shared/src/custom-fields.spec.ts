import { describe, expect, it } from "vitest";
import {
  CANDIDATE_FIELD_ROLES,
  CANDIDATE_FIELD_TYPES,
  CANDIDATE_FIELDS_MAX,
  CUSTOM_FIELD_CHOICE_TYPES,
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_ENTITY_LABEL,
  CUSTOM_FIELD_ROLES,
  CUSTOM_FIELD_TYPE_LABEL,
  CUSTOM_FIELD_TYPES,
  CUSTOM_FIELDS_MAX_PER_ENTITY,
  canManageCandidateFields,
  canManageCustomFields,
  isChoiceFieldType,
} from "./custom-fields.js";
import { ROLES } from "./roles.js";

describe("custom fields", () => {
  it("lists the original and the new types", () => {
    expect([...CUSTOM_FIELD_TYPES]).toEqual([
      "TEXT",
      "NUMBER",
      "DATE",
      "BOOLEAN",
      "SELECT",
      "TEXTAREA",
      "MULTISELECT",
      "URL",
      "EMAIL",
      "PHONE",
    ]);
  });

  it("labels every type", () => {
    for (const t of CUSTOM_FIELD_TYPES) expect(CUSTOM_FIELD_TYPE_LABEL[t]).toBeTruthy();
  });

  it("lists the four entities and labels each", () => {
    expect([...CUSTOM_FIELD_ENTITIES]).toEqual(["CANDIDATE", "CLIENT", "REQUIREMENT", "VENDOR"]);
    for (const e of CUSTOM_FIELD_ENTITIES) expect(CUSTOM_FIELD_ENTITY_LABEL[e]).toBeTruthy();
  });

  it("caps live fields at 30 per entity", () => {
    expect(CUSTOM_FIELDS_MAX_PER_ENTITY).toBe(30);
  });

  it("lets only the Owner manage fields", () => {
    expect([...CUSTOM_FIELD_ROLES]).toEqual(["BOSS"]);
    for (const r of ROLES) expect(canManageCustomFields(r)).toBe(r === "BOSS");
  });

  it("knows the choice types", () => {
    expect([...CUSTOM_FIELD_CHOICE_TYPES]).toEqual(["SELECT", "MULTISELECT"]);
    expect(isChoiceFieldType("SELECT")).toBe(true);
    expect(isChoiceFieldType("MULTISELECT")).toBe(true);
    expect(isChoiceFieldType("TEXT")).toBe(false);
  });

  it("keeps the old candidate names as aliases", () => {
    expect([...CANDIDATE_FIELD_TYPES]).toEqual(["TEXT", "NUMBER", "DATE", "BOOLEAN", "SELECT"]);
    expect(CANDIDATE_FIELD_ROLES).toBe(CUSTOM_FIELD_ROLES);
    expect(CANDIDATE_FIELDS_MAX).toBe(CUSTOM_FIELDS_MAX_PER_ENTITY);
    expect(canManageCandidateFields("BOSS")).toBe(true);
    expect(canManageCandidateFields("MANAGER")).toBe(false);
  });
});
