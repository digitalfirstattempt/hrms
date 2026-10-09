import { EXPENSE_STATUS_LABEL, type ExpenseStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";

const TONE: Record<ExpenseStatus, Tone> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
};

export function ExpenseStatusBadge({ status }: { status: ExpenseStatus }) {
  return <StatusBadge tone={TONE[status]}>{EXPENSE_STATUS_LABEL[status]}</StatusBadge>;
}
