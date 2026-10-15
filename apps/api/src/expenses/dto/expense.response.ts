import {
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  ROLES,
  type ExpenseCategory,
  type ExpenseStatus,
  type Page,
  type Role,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A staff member named on an expense. */
export class ExpensePerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

/** One audit row: who moved the expense from which status to which, and when. */
export class ExpenseStatusChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Null on the first row, when the expense was logged. */
  @ApiProperty({ enum: EXPENSE_STATUSES, nullable: true })
  fromStatus: ExpenseStatus | null;

  @ApiProperty({ enum: EXPENSE_STATUSES })
  toStatus: ExpenseStatus;

  @ApiProperty({ type: ExpensePerson })
  changedBy: ExpensePerson;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** An expense in the list, and the body of every expense route. */
export class ExpenseResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Shown as EXP-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: EXPENSE_CATEGORIES })
  category: ExpenseCategory;

  /** Integer paise. */
  @ApiProperty()
  amountPaise: number;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  spentOn: string;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  @ApiProperty({ enum: EXPENSE_STATUSES })
  status: ExpenseStatus;

  @ApiProperty({ type: ExpensePerson })
  submittedBy: ExpensePerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Status log, oldest first. At most two rows: logged, then approved or rejected. */
  @ApiProperty({ type: [ExpenseStatusChangeResponse] })
  history: ExpenseStatusChangeResponse[];

  /** Whether the signed-in user may approve or reject it now. The API checks again on the action. */
  @ApiProperty()
  canDecide: boolean;
}

export class ExpensePage implements Page<ExpenseResponse> {
  @ApiProperty({ type: [ExpenseResponse] })
  items: ExpenseResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /**
   * Sum of `amountPaise` over every expense matching the filters, not just this page. Rejected
   * expenses are left out unless the list is filtered to `REJECTED` (D-063).
   */
  @ApiProperty()
  totalAmountPaise: number;
}
