import type { DeductionCategory, EmployeeType, PayComponentKind, Role } from "@fa/shared";

/** What the shared deduction and earning panels read from a component (T-505, T-750, D-083); an earning has no yearly limit. */
export type PayComponent = {
  id: string;
  name: string;
  kind: PayComponentKind;
  value: number;
  capPaise: number | null;
  yearlyCapPaise?: number | null;
  /** Deductions only (T-1340, D-1123). */
  category?: DeductionCategory;
  /** Deductions only (T-752, D-085): empty = everyone. */
  appliesToRoles?: Role[];
  appliesToEmployeeTypes?: EmployeeType[];
  /** Deductions only (T-2337, D-22337): department keys; empty = every department. */
  appliesToDepartments?: string[];
  /** Deductions only (T-2337): the version's first day (`YYYY-MM-DD`), its number and whether it is in force today. */
  effectiveFrom?: string | null;
  version?: number;
  inForce?: boolean;
  active: boolean;
  sortOrder: number;
};

/** What the add/edit form sends; `yearlyCapPaise` is set only on a deduction. */
export type PayComponentBody = {
  name: string;
  kind: PayComponentKind;
  value: number;
  capPaise: number | null;
  yearlyCapPaise?: number | null;
  category?: DeductionCategory;
  appliesToRoles?: Role[];
  appliesToEmployeeTypes?: EmployeeType[];
  appliesToDepartments?: string[];
  /** Deductions only: left out = from the start on add, next month on edit (T-2337). */
  effectiveFrom?: string;
  active: boolean;
  sortOrder: number;
};

/** A TanStack mutation as the shared panels use it. */
export type SaveMutation<V> = { mutate: (variables: V, options: { onSuccess: () => void }) => void; isPending: boolean; error: unknown };

/** One change-log row, as `describeChanges` and the log read it. */
export type PayComponentChange = {
  id: string;
  action: "CREATED" | "UPDATED" | "ARCHIVED";
  from: Omit<PayComponent, "id"> | null;
  to: Omit<PayComponent, "id">;
  changedBy: { id: string; name: string };
  createdAt: string;
};

/** A paged query as the shared panels use it. */
export type PagedQuery<T> = {
  data: { items: T[]; total: number; page: number; pageSize: number } | undefined;
  error: unknown;
  isPending: boolean;
  refetch: () => unknown;
};
