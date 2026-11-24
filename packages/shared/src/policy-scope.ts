import { EMPLOYEE_TYPES, type EmployeeType } from "./employees.js";
import type { AppSettingKey } from "./app-settings.js";
import type { Role } from "./roles.js";

/**
 * Who a policy value applies to (T-2149, D-2149, Excel ORG-058, ORG-061, NEW-018, NEW-019). Most specific first: one employee,
 * then an employee group (the employee type, `EMPLOYEE_TYPES`), then a department (`users.department`, matched without case),
 * then the whole agency. The most specific scope that sets a value wins (`resolveScoped`). Prisma enum `PolicyScopeKind`.
 */
export const POLICY_SCOPE_KINDS = ["EMPLOYEE", "EMPLOYEE_TYPE", "DEPARTMENT", "AGENCY"] as const;
export type PolicyScopeKind = (typeof POLICY_SCOPE_KINDS)[number];

export const POLICY_SCOPE_LABEL: Record<PolicyScopeKind, string> = {
  EMPLOYEE: "One employee",
  EMPLOYEE_TYPE: "Employee group",
  DEPARTMENT: "Department",
  AGENCY: "Whole agency",
};

/** Who sets and reads scoped attendance rules: the Owner, like the agency-wide attendance settings (D-072). */
export const ATTENDANCE_RULE_ROLES = ["BOSS"] as const satisfies readonly Role[];

/** Live scoped attendance rule sets an agency may hold, so the read for a run of people stays bounded. */
export const ATTENDANCE_RULE_OVERRIDES_MAX = 2000;

export const POLICY_SCOPE_DEPARTMENT_MAX = 80;

/** Departments one holiday may name (T-2190, D-22190); none = a holiday for everyone. */
export const HOLIDAY_DEPARTMENTS_MAX = 50;

/** Late mark grace (NEW-018): minutes after the shift start a check-in is still on time. The limits a rule may set. */
export const LATE_GRACE_MINUTES_MAX = 240;

/** A department as a scope key: trimmed, inner spaces collapsed, lower case, so "Sales " and "sales" are one department. */
export function departmentKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** The person a scoped value is resolved for. */
export interface PolicySubject {
  id: string;
  department: string | null;
  employeeType: EmployeeType;
}

/** One scope, as stored: `scopeValue` is the user id, the employee type, the department key, or "" for the agency. */
export interface PolicyScope {
  scopeKind: PolicyScopeKind;
  scopeValue: string;
}

/** The scopes that reach `subject`, most specific first (the agency last). */
export function scopesOf(subject: PolicySubject): PolicyScope[] {
  const scopes: PolicyScope[] = [
    { scopeKind: "EMPLOYEE", scopeValue: subject.id },
    { scopeKind: "EMPLOYEE_TYPE", scopeValue: subject.employeeType },
  ];
  const department = subject.department ? departmentKey(subject.department) : "";
  if (department) scopes.push({ scopeKind: "DEPARTMENT", scopeValue: department });
  scopes.push({ scopeKind: "AGENCY", scopeValue: "" });
  return scopes;
}

/** How specific a scope is: 0 for one employee up to 3 for the agency. */
export function scopeRank(kind: PolicyScopeKind): number {
  return POLICY_SCOPE_KINDS.indexOf(kind);
}

/** Whether a stored scope reaches `subject`. */
export function scopeReaches(scope: PolicyScope, subject: PolicySubject): boolean {
  return scopesOf(subject).some((s) => s.scopeKind === scope.scopeKind && s.scopeValue === scope.scopeValue);
}

/**
 * Of `rows`, the one of the most specific scope that reaches `subject` (employee > group > department > agency), or null.
 * Rows of one scope must already be narrowed to one (for dated versions, the one in force).
 */
export function mostSpecific<T extends PolicyScope>(rows: readonly T[], subject: PolicySubject): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (!scopeReaches(row, subject)) continue;
    if (best === null || scopeRank(row.scopeKind) < scopeRank(best.scopeKind)) best = row;
  }
  return best;
}

/** A scoped value with the scope it came from; `AGENCY` with no override means the agency-wide setting. */
export interface ScopedValue<V> {
  value: V;
  scopeKind: PolicyScopeKind;
}

/**
 * Per field: the value of the most specific row that reaches `subject` and sets the field (not null), else the agency value.
 * A rule set for one department therefore changes only the fields it names, and only for that department.
 */
export function resolveScoped<K extends string, R extends PolicyScope & { [F in K]: number | null }>(
  fields: readonly K[],
  agency: Record<K, number>,
  rows: readonly R[],
  subject: PolicySubject,
): Record<K, ScopedValue<number>> {
  const reaching = rows
    .filter((r) => scopeReaches(r, subject))
    .sort((a, b) => scopeRank(a.scopeKind) - scopeRank(b.scopeKind));
  const out = {} as Record<K, ScopedValue<number>>;
  for (const field of fields) {
    const row = reaching.find((r) => r[field] !== null);
    const value = row ? row[field] : null;
    out[field] = row && value !== null ? { value, scopeKind: row.scopeKind } : { value: agency[field], scopeKind: "AGENCY" };
  }
  return out;
}

/** The attendance values a scope may set (T-2149). Each falls back to its agency setting in `APP_SETTINGS` when not set. */
export const ATTENDANCE_RULE_FIELDS = [
  "activeHoursTargetMinutes",
  "lunchAllowanceMinutes",
  "teaAllowanceMinutes",
  "lateGraceMinutes",
  "halfDayThresholdMinutes",
  "idleMinutes",
] as const;
export type AttendanceRuleField = (typeof ATTENDANCE_RULE_FIELDS)[number];

export const ATTENDANCE_RULE_FIELD_LABEL: Record<AttendanceRuleField, string> = {
  activeHoursTargetMinutes: "Daily active-hours target (minutes)",
  lunchAllowanceMinutes: "Lunch break allowance (minutes)",
  teaAllowanceMinutes: "Tea break allowance (minutes)",
  lateGraceMinutes: "Late mark grace (minutes)",
  halfDayThresholdMinutes: "Half-day threshold (minutes, 0 = half the shift)",
  idleMinutes: "Inactivity before Idle and auto break (minutes)",
};

/** The `APP_SETTINGS` key each attendance rule falls back to. */
export const ATTENDANCE_RULE_SETTING = {
  activeHoursTargetMinutes: "attendance.activeHoursTargetMinutes",
  lunchAllowanceMinutes: "attendance.lunchAllowanceMinutes",
  teaAllowanceMinutes: "attendance.teaAllowanceMinutes",
  lateGraceMinutes: "attendance.lateGraceMinutes",
  halfDayThresholdMinutes: "attendance.halfDayThresholdMinutes",
  idleMinutes: "presence.idleMinutes",
} as const satisfies Record<AttendanceRuleField, AppSettingKey>;

/** The limits of each rule, the same as its agency setting. */
export const ATTENDANCE_RULE_LIMITS: Record<AttendanceRuleField, { min: number; max: number }> = {
  activeHoursTargetMinutes: { min: 0, max: 1440 },
  lunchAllowanceMinutes: { min: 0, max: 240 },
  teaAllowanceMinutes: { min: 0, max: 240 },
  lateGraceMinutes: { min: 0, max: LATE_GRACE_MINUTES_MAX },
  halfDayThresholdMinutes: { min: 0, max: 1440 },
  idleMinutes: { min: 1, max: 120 },
};

/**
 * The overtime values a scope may set (T-2331, D-22331, NEW-018). They have no `attendance.*` agency setting: the payroll cycle
 * policy version in force (then the payroll default) is the baseline, so a scope value only overrides it. A null is not set.
 */
export const ATTENDANCE_OVERTIME_FIELDS = ["overtimeStandardMinutes", "overtimeMultiplierBp"] as const;
export type AttendanceOvertimeField = (typeof ATTENDANCE_OVERTIME_FIELDS)[number];

export const ATTENDANCE_OVERTIME_FIELD_LABEL: Record<AttendanceOvertimeField, string> = {
  overtimeStandardMinutes: "Overtime starts after (minutes worked in a day)",
  overtimeMultiplierBp: "Overtime pay multiplier (basis points, 15000 = 1.5 times)",
};

export const ATTENDANCE_OVERTIME_LIMITS: Record<AttendanceOvertimeField, { min: number; max: number }> = {
  overtimeStandardMinutes: { min: 60, max: 960 },
  overtimeMultiplierBp: { min: 10_000, max: 30_000 },
};

/**
 * Per overtime field: the value of the most specific row that reaches `subject` and sets it, else null (the payroll policy
 * decides). The same order as `resolveScoped`: employee > group > department.
 */
export function resolveOvertimeScoped<R extends PolicyScope & { [F in AttendanceOvertimeField]: number | null }>(
  rows: readonly R[],
  subject: PolicySubject,
): Record<AttendanceOvertimeField, number | null> {
  const reaching = rows
    .filter((r) => scopeReaches(r, subject))
    .sort((a, b) => scopeRank(a.scopeKind) - scopeRank(b.scopeKind));
  const out = {} as Record<AttendanceOvertimeField, number | null>;
  for (const field of ATTENDANCE_OVERTIME_FIELDS) {
    out[field] = reaching.find((r) => r[field] !== null)?.[field] ?? null;
  }
  return out;
}

/** Whether `value` is an employee type, for a scope value read from a form. */
export function isEmployeeType(value: string): value is EmployeeType {
  return (EMPLOYEE_TYPES as readonly string[]).includes(value);
}
