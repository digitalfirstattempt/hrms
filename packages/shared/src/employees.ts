import type { Role } from "./roles.js";

/** Employee type on a staff profile (T-401). The API's Prisma enum `EmployeeType` uses this list. */
export const EMPLOYEE_TYPES = ["FULL_TIME", "INTERN"] as const;
export type EmployeeType = (typeof EMPLOYEE_TYPES)[number];

export const EMPLOYEE_TYPE_LABEL: Record<EmployeeType, string> = {
  FULL_TIME: "Full time",
  INTERN: "Intern",
};

/** How often an employee is paid (T-401; payroll uses it later). The API's Prisma enum `PaymentFrequency` uses this list. */
export const PAYMENT_FREQUENCIES = ["MONTHLY", "WEEKLY"] as const;
export type PaymentFrequency = (typeof PAYMENT_FREQUENCIES)[number];

export const PAYMENT_FREQUENCY_LABEL: Record<PaymentFrequency, string> = {
  MONTHLY: "Monthly",
  WEEKLY: "Weekly",
};

/**
 * Roles that see and set an employee's salary (T-406, D-014). The API leaves `salaryPaise` out of
 * every employee response for any other role, and only these roles may call `PATCH /employees/:id/salary`.
 */
export const SALARY_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

export function canSeeSalary(role: Role): boolean {
  return SALARY_ROLES.some((r) => r === role);
}

/**
 * What a staff change-log row records (T-414, T-450, D-060): a role, a reporting line or an archive.
 * The API's Prisma enum `UserChangeKind` uses this list.
 */
export const USER_CHANGE_KINDS = ["ROLE", "REPORTING_LINE", "ARCHIVE"] as const;
export type UserChangeKind = (typeof USER_CHANGE_KINDS)[number];

export const USER_CHANGE_KIND_LABEL: Record<UserChangeKind, string> = {
  ROLE: "Role",
  REPORTING_LINE: "Reports to",
  ARCHIVE: "Archived",
};
