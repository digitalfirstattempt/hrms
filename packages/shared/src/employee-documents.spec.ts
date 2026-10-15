import { describe, expect, it } from "vitest";
import { canManageEmployeeDocuments, canReadEmployeeDocuments, EMPLOYEE_DOCUMENT_ROLES } from "./employee-documents.js";
import { ROLES } from "./roles.js";

describe("employee documents access (D-056)", () => {
  it("lets only the Owner and Accounts manage any employee's documents", () => {
    expect(ROLES.filter(canManageEmployeeDocuments)).toEqual([...ROLES].filter((r) => r === "BOSS" || r === "ACCOUNTS"));
    expect([...EMPLOYEE_DOCUMENT_ROLES].sort()).toEqual(["ACCOUNTS", "BOSS"]);
  });

  it("lets everyone read their own and only the managing roles read another's", () => {
    for (const role of ROLES) {
      expect(canReadEmployeeDocuments({ id: "a", role }, "a")).toBe(true);
      expect(canReadEmployeeDocuments({ id: "a", role }, "b")).toBe(canManageEmployeeDocuments(role));
    }
  });
});
