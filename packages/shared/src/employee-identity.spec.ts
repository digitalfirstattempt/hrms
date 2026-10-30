import { describe, expect, it } from "vitest";
import {
  canManageEmployeeIdentity,
  canReadEmployeeIdentity,
  canWriteEmployeeIdentity,
  IDENTITY_FIELDS,
  IDENTITY_FIELD_LABEL,
  IDENTITY_ROLES,
  IDENTITY_SECRET_FIELDS,
} from "./employee-identity.js";
import { ROLES } from "./roles.js";

describe("employee identity access (D-096)", () => {
  it("lets only the Owner and Accounts manage any employee's identity", () => {
    expect([...IDENTITY_ROLES].sort()).toEqual(["ACCOUNTS", "BOSS"]);
    expect(ROLES.filter(canManageEmployeeIdentity).sort()).toEqual(["ACCOUNTS", "BOSS"]);
  });

  it("lets everyone read their own and only the managing roles read another's", () => {
    for (const role of ROLES) {
      expect(canReadEmployeeIdentity({ id: "a", role }, "a")).toBe(true);
      expect(canReadEmployeeIdentity({ id: "a", role }, "b")).toBe(canManageEmployeeIdentity(role));
    }
  });

  it("lets the Owner write anyone's, Accounts anyone's but their own, and nobody else write", () => {
    for (const role of ROLES) {
      expect(canWriteEmployeeIdentity({ id: "a", role }, "b")).toBe(canManageEmployeeIdentity(role));
      expect(canWriteEmployeeIdentity({ id: "a", role }, "a")).toBe(role === "BOSS");
    }
  });

  it("labels every field and keeps the secret ones a subset", () => {
    for (const field of IDENTITY_FIELDS) expect(IDENTITY_FIELD_LABEL[field]).not.toBe("");
    for (const field of IDENTITY_SECRET_FIELDS) expect(IDENTITY_FIELDS).toContain(field);
  });
});
