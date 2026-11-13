import { type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One dated version of the payroll cycle rules (T-1636, D-1161). */
export class PayrollCyclePolicyResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  version: number;

  @ApiProperty({ example: '2026-12-01' })
  effectiveFrom: string;

  @ApiProperty()
  cycleStartDay: number;

  @ApiProperty()
  reason: string;

  @ApiProperty()
  createdByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** True for the version in force today. */
  @ApiProperty()
  inForce: boolean;
}

export class PayrollCyclePolicyPage implements Page<PayrollCyclePolicyResponse> {
  @ApiProperty({ type: [PayrollCyclePolicyResponse] })
  items: PayrollCyclePolicyResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** The rules a month's payroll cycle runs with, from the version in force on its first day. */
export class PayrollCycleForMonthResponse {
  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty()
  cycleStartDay: number;

  @ApiProperty({ example: '2026-10-26' })
  first: string;

  @ApiProperty({ example: '2026-11-25' })
  last: string;

  /** The version number that applies; null when none is set (the calendar month). */
  @ApiProperty({ type: Number, nullable: true })
  version: number | null;
}
