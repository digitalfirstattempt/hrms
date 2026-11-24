import { describe, expect, it } from "vitest";
import { APP_SETTINGS } from "./app-settings.js";
import {
  ATTENDANCE_RULE_FIELDS,
  ATTENDANCE_RULE_LIMITS,
  ATTENDANCE_RULE_SETTING,
  departmentKey,
  mostSpecific,
  resolveOvertimeScoped,
  resolveScoped,
  scopesOf,
  type PolicySubject,
} from "./policy-scope.js";

const deepa: PolicySubject = { id: "u-1", department: "  Sales  Team ", employeeType: "INTERN" };

describe("policy scope (T-2149)", () => {
  it("normalises a department so case and spaces do not split it", () => {
    expect(departmentKey("  Sales  Team ")).toBe("sales team");
    expect(departmentKey("SALES TEAM")).toBe("sales team");
  });

  it("lists the scopes most specific first, the agency last", () => {
    expect(scopesOf(deepa)).toEqual([
      { scopeKind: "EMPLOYEE", scopeValue: "u-1" },
      { scopeKind: "EMPLOYEE_TYPE", scopeValue: "INTERN" },
      { scopeKind: "DEPARTMENT", scopeValue: "sales team" },
      { scopeKind: "AGENCY", scopeValue: "" },
    ]);
    expect(scopesOf({ ...deepa, department: null }).map((s) => s.scopeKind)).toEqual(["EMPLOYEE", "EMPLOYEE_TYPE", "AGENCY"]);
  });

  it("picks employee over group over department over agency", () => {
    const rows = [
      { scopeKind: "AGENCY" as const, scopeValue: "", n: 1 },
      { scopeKind: "DEPARTMENT" as const, scopeValue: "sales team", n: 2 },
      { scopeKind: "EMPLOYEE_TYPE" as const, scopeValue: "INTERN", n: 3 },
      { scopeKind: "EMPLOYEE" as const, scopeValue: "u-1", n: 4 },
    ];
    expect(mostSpecific(rows, deepa)?.n).toBe(4);
    expect(mostSpecific(rows.slice(0, 3), deepa)?.n).toBe(3);
    expect(mostSpecific(rows.slice(0, 2), deepa)?.n).toBe(2);
    expect(mostSpecific(rows.slice(0, 1), deepa)?.n).toBe(1);
    // Rows for someone else, another group or another department never reach Deepa.
    const others = [
      { scopeKind: "EMPLOYEE" as const, scopeValue: "u-2", n: 5 },
      { scopeKind: "EMPLOYEE_TYPE" as const, scopeValue: "FULL_TIME", n: 6 },
      { scopeKind: "DEPARTMENT" as const, scopeValue: "accounts", n: 7 },
    ];
    expect(mostSpecific(others, deepa)).toBeNull();
  });

  it("resolves each field on its own, falling back to the agency value", () => {
    const agency = { a: 10, b: 20 };
    const rows = [
      { scopeKind: "DEPARTMENT" as const, scopeValue: "sales team", a: 11, b: 21 },
      { scopeKind: "EMPLOYEE" as const, scopeValue: "u-1", a: 12, b: null },
    ];
    expect(resolveScoped(["a", "b"], agency, rows, deepa)).toEqual({
      a: { value: 12, scopeKind: "EMPLOYEE" },
      b: { value: 21, scopeKind: "DEPARTMENT" },
    });
    expect(resolveScoped(["a", "b"], agency, rows, { ...deepa, department: "Accounts" })).toEqual({
      a: { value: 12, scopeKind: "EMPLOYEE" },
      b: { value: 20, scopeKind: "AGENCY" },
    });
    // 0 is a value a scope sets (a target switched off), not a missing one.
    const off = [{ scopeKind: "EMPLOYEE_TYPE" as const, scopeValue: "INTERN", a: 0, b: null }];
    expect(resolveScoped(["a", "b"], agency, off, deepa).a).toEqual({ value: 0, scopeKind: "EMPLOYEE_TYPE" });
  });

  it("keeps each rule's limits equal to its agency setting", () => {
    for (const field of ATTENDANCE_RULE_FIELDS) {
      const def = APP_SETTINGS[ATTENDANCE_RULE_SETTING[field]];
      expect(def.type).toBe("integer");
      if (def.type !== "integer") continue;
      expect(ATTENDANCE_RULE_LIMITS[field]).toEqual({ min: def.min, max: def.max });
    }
    expect(APP_SETTINGS["attendance.lateGraceMinutes"].default).toBe(0);
  });

  it("sets the inactivity threshold per scope within the agency setting's limits (T-2331)", () => {
    expect(ATTENDANCE_RULE_FIELDS).toContain("idleMinutes");
    expect(ATTENDANCE_RULE_SETTING.idleMinutes).toBe("presence.idleMinutes");
  });

  it("resolves overtime per field, null where no scope sets it so the payroll policy decides (T-2331)", () => {
    const rows = [
      { scopeKind: "DEPARTMENT" as const, scopeValue: "sales team", overtimeStandardMinutes: 420, overtimeMultiplierBp: 20_000 },
      { scopeKind: "EMPLOYEE" as const, scopeValue: "u-1", overtimeStandardMinutes: null, overtimeMultiplierBp: 15_000 },
    ];
    expect(resolveOvertimeScoped(rows, deepa)).toEqual({ overtimeStandardMinutes: 420, overtimeMultiplierBp: 15_000 });
    expect(resolveOvertimeScoped(rows, { ...deepa, id: "u-2", department: "Accounts" })).toEqual({
      overtimeStandardMinutes: null,
      overtimeMultiplierBp: null,
    });
  });
});
