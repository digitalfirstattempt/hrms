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
