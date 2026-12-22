/**
 * Overtime in payroll (T-1911, D-1911). Overtime is the worked minutes of a day (breaks out) past the policy's standard
 * day. It is paid only when the policy version in force sets a multiplier; with none it is counted but costs nothing.
 */

/** The overtime earning line of a payslip or a final settlement. */
export const OVERTIME_LINE_NAME = 'Overtime';

/** Minutes past `standardMinutes` summed over each checked-out day's worked minutes. A day still open counts nothing. */
export function overtimeMinutesIn(
  workedByDay: readonly (number | null)[],
  standardMinutes: number,
): number {
  let total = 0;
  for (const worked of workedByDay) {
    if (worked !== null && worked > standardMinutes) {
      total += worked - standardMinutes;
    }
  }
  return total;
}

/**
 * Overtime pay: the minute rate is salary / (working days x standard minutes), times the minutes, times the multiplier,
 * rounded half up to the paisa. BigInt, because salary x minutes x multiplier passes 2^53. A period with no working day,
 * no minutes or no multiplier pays nothing.
 */
export function overtimePaise(
  salaryPaise: number,
  overtimeMinutes: number,
  workingDays: number,
  standardMinutes: number,
  multiplierBp: number | null,
): number {
  if (
    multiplierBp === null ||
    overtimeMinutes <= 0 ||
    workingDays <= 0 ||
    standardMinutes <= 0 ||
    salaryPaise <= 0
  ) {
    return 0;
  }
  const numerator =
    BigInt(salaryPaise) * BigInt(overtimeMinutes) * BigInt(multiplierBp);
  const denominator = BigInt(workingDays) * BigInt(standardMinutes) * 10_000n;
  return Number((numerator * 2n + denominator) / (denominator * 2n));
}
