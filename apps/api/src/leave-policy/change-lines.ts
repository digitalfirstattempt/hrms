import {
  EMPLOYEE_TYPE_LABEL,
  EMPLOYEE_TYPES,
  type EmployeeType,
  type LeavePolicyAction,
  type LeavePolicySubject,
} from '@fa/shared';

/** A leave type as an audit row keeps it (T-419, T-762); rows older than T-762 lack the last three fields. */
interface TypeFields {
  name: string;
  paid: boolean;
  yearlyAllowanceDays: number | null;
  carryForwardDays: number;
  prorateFirstYear: boolean;
  appliesToEmployeeTypes: EmployeeType[];
  /** Rows older than T-2190 lack it (false). */
  compOff: boolean;
  active: boolean;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Reads an audit row's JSON, filling what old rows lack with the defaults those rows had. */
function typeFields(value: unknown): TypeFields | null {
  const row = record(value);
  if (!row) return null;
  const types = Array.isArray(row.appliesToEmployeeTypes)
    ? row.appliesToEmployeeTypes
    : [];
  return {
    name: typeof row.name === 'string' ? row.name : '',
    paid: row.paid === true,
    yearlyAllowanceDays:
      typeof row.yearlyAllowanceDays === 'number'
        ? row.yearlyAllowanceDays
        : null,
    carryForwardDays:
      typeof row.carryForwardDays === 'number' ? row.carryForwardDays : 0,
    prorateFirstYear: row.prorateFirstYear === true,
    appliesToEmployeeTypes: EMPLOYEE_TYPES.filter((t) => types.includes(t)),
    compOff: row.compOff === true,
    active: row.active !== false,
  };
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

function typeList(types: EmployeeType[]): string {
  return types.length === 0
    ? 'every employee type'
    : types.map((t) => EMPLOYEE_TYPE_LABEL[t]).join(', ');
}

/** One line per setting of a new leave type, e.g. "Paid", "12 days a year". */
function typeSummary(t: TypeFields): string[] {
  const lines = [t.paid ? 'Paid' : 'Unpaid'];
  lines.push(
    t.yearlyAllowanceDays === null
      ? 'No yearly limit'
      : `${days(t.yearlyAllowanceDays)} a year`,
  );
  if (t.carryForwardDays > 0) {
    lines.push(`Carries up to ${days(t.carryForwardDays)} into the next year`);
  }
  if (t.prorateFirstYear) lines.push('First year is pro-rated');
  if (t.appliesToEmployeeTypes.length > 0) {
    lines.push(`For ${typeList(t.appliesToEmployeeTypes)} only`);
  }
  if (t.compOff) lines.push('Comp-off: days come from work on holidays');
  return lines;
}

/** What moved between two versions of a leave type, one sentence each. */
function typeMoves(from: TypeFields, to: TypeFields): string[] {
  const lines: string[] = [];
  if (from.name !== to.name) {
    lines.push(`Name changed from ${from.name} to ${to.name}`);
  }
  if (from.paid !== to.paid) {
    lines.push(
      `Changed from ${from.paid ? 'paid' : 'unpaid'} to ${to.paid ? 'paid' : 'unpaid'}`,
    );
  }
  if (from.yearlyAllowanceDays !== to.yearlyAllowanceDays) {
    const show = (n: number | null) => (n === null ? 'no limit' : days(n));
    lines.push(
      `Yearly allowance changed from ${show(from.yearlyAllowanceDays)} to ${show(to.yearlyAllowanceDays)}`,
    );
  }
  if (from.carryForwardDays !== to.carryForwardDays) {
    const show = (n: number) => (n === 0 ? 'none' : `up to ${days(n)}`);
    lines.push(
      `Carry-forward changed from ${show(from.carryForwardDays)} to ${show(to.carryForwardDays)}`,
    );
  }
  if (from.prorateFirstYear !== to.prorateFirstYear) {
    lines.push(
      to.prorateFirstYear
        ? 'First year is now pro-rated'
        : 'First year is no longer pro-rated',
    );
  }
  if (from.appliesToEmployeeTypes.join() !== to.appliesToEmployeeTypes.join()) {
    lines.push(
      `Available to ${typeList(to.appliesToEmployeeTypes)} (was ${typeList(from.appliesToEmployeeTypes)})`,
    );
  }
  if (from.compOff !== to.compOff) {
    lines.push(
      to.compOff ? 'Now the comp-off type' : 'No longer the comp-off type',
    );
  }
  if (from.active !== to.active) {
    lines.push(to.active ? 'Back in use' : 'Retired');
  }
  return lines;
}

function weeklyOffNames(value: unknown): string | null {
  const names = record(value)?.names;
  if (!Array.isArray(names) || !names.every((n) => typeof n === 'string')) {
    return null;
  }
  return names.length === 0 ? 'no weekly off' : names.join(', ');
}

/** A holiday for some departments only says which (T-2190); one for everyone needs no line. */
function holidayLines(value: unknown): string[] {
  const departments = record(value)?.departments;
  return Array.isArray(departments) &&
    departments.length > 0 &&
    departments.every((d) => typeof d === 'string')
    ? [`For ${departments.join(', ')} only`]
    : [];
}

/** Whether the audit row added, changed or removed its subject. */
export function actionOf(from: unknown, to: unknown): LeavePolicyAction {
  if (from === null || from === undefined) return 'CREATED';
  if (to === null || to === undefined) return 'DELETED';
  return 'UPDATED';
}

/**
 * The sentences that say what an audit row changed, for the Owner's log (T-762, D-087). The label
 * already names the type, the holiday (date and name) or "Weekly offs", so a holiday add or
 * remove needs no more.
 */
export function describeChange(
  subject: LeavePolicySubject,
  from: unknown,
  to: unknown,
): string[] {
  if (subject === 'WEEKLY_OFF') {
    const was = weeklyOffNames(from);
    const now = weeklyOffNames(to);
    // Only a scope's own days can be removed (T-2331a); the agency's are changed, never deleted.
    if (now === null) return was === null ? [] : [`Was ${was}`];
    return [`Now ${now}${was === null ? '' : ` (was ${was})`}`];
  }
  if (subject === 'HOLIDAY') return holidayLines(to ?? from);
  const before = typeFields(from);
  const after = typeFields(to);
  if (after && before) return typeMoves(before, after);
  if (after) return typeSummary(after);
  return [];
}
