import {
  OVERTIME_STANDARD_MINUTES_DEFAULT,
  type AttendanceOvertimeField,
} from '@fa/shared';

/** What the payroll policy decides about overtime and unpaid leave (T-1911, D-1911). */
export interface PayRules {
  /** Basis points of the hourly rate; null = overtime is not paid. */
  overtimeMultiplierBp: number | null;
  overtimeStandardMinutes: number;
  unpaidLeaveDeducts: boolean;
}

/** No version, or a weekly run: overtime is not paid and unpaid leave takes pay off, as before T-1911. */
export const DEFAULT_PAY_RULES: PayRules = {
  overtimeMultiplierBp: null,
  overtimeStandardMinutes: OVERTIME_STANDARD_MINUTES_DEFAULT,
  unpaidLeaveDeducts: true,
};

/** The rules of the cycle policy version a payslip or a final settlement runs on. */
export function payRulesOf(
  version: {
    overtimeMultiplierBp?: number | null;
    overtimeStandardMinutes?: number | null;
    unpaidLeaveDeducts?: boolean | null;
  } | null,
): PayRules {
  if (!version) return DEFAULT_PAY_RULES;
  return {
    overtimeMultiplierBp: version.overtimeMultiplierBp ?? null,
    overtimeStandardMinutes:
      version.overtimeStandardMinutes ?? OVERTIME_STANDARD_MINUTES_DEFAULT,
    unpaidLeaveDeducts: version.unpaidLeaveDeducts ?? true,
  };
}

/** Scoped attendance rules set overtime first (employee > group > department), then the cycle policy (T-2331, D-22331). */
export function overtimeRuleOf(
  scoped: Record<AttendanceOvertimeField, number | null> | undefined,
  pay: PayRules,
): { multiplierBp: number | null; standardMinutes: number } {
  return {
    multiplierBp: scoped?.overtimeMultiplierBp ?? pay.overtimeMultiplierBp,
    standardMinutes:
      scoped?.overtimeStandardMinutes ?? pay.overtimeStandardMinutes,
  };
}
