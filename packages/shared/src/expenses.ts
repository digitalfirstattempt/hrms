/** Where an expense is in its approval (T-503). The API's Prisma enum `ExpenseStatus` uses this list. */
export const EXPENSE_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

/** What a business expense was for (T-503). The API's Prisma enum `ExpenseCategory` uses this list. */
export const EXPENSE_CATEGORIES = ["TRAVEL", "FOOD", "OFFICE_SUPPLIES", "RENT", "UTILITIES", "SOFTWARE", "MARKETING", "OTHER"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  TRAVEL: "Travel",
  FOOD: "Food",
  OFFICE_SUPPLIES: "Office supplies",
  RENT: "Rent",
  UTILITIES: "Utilities",
  SOFTWARE: "Software",
  MARKETING: "Marketing",
  OTHER: "Other",
};
