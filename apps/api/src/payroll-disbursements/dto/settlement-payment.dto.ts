import {
  DISBURSEMENT_OUTCOMES,
  MAX_DISBURSEMENT_REASON,
  MONTH_PATTERN,
  type DisbursementOutcome,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';
import { DisbursementReferenceFields } from './record-disbursement.dto.js';

export const SETTLEMENT_PAYMENT_STATES = ['UNPAID', 'PAID'] as const;
export type SettlementPaymentState = (typeof SETTLEMENT_PAYMENT_STATES)[number];

/**
 * `POST /settlement-payments` (T-1092, D-1105): the bank paid an approved final settlement, or refused it. The amount is
 * always the settlement's net and is never sent; the recorder comes from the session.
 */
export class PaySettlementDto extends DisbursementReferenceFields {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a settlement.' })
  settlementId: string;

  @ApiProperty({ enum: DISBURSEMENT_OUTCOMES })
  @IsIn(DISBURSEMENT_OUTCOMES, { message: 'Choose paid or failed.' })
  outcome: DisbursementOutcome;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_DISBURSEMENT_REASON,
    description: "The bank's reason; required when the outcome is failed.",
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Enter the reason as text.' })
  @MaxLength(MAX_DISBURSEMENT_REASON)
  reason?: string | null;
}

/** `GET /settlement-payments`: approved settlements of one exit month. `q` matches the employee's name or email. */
export class ListSettlementPaymentsQuery extends PaginationQuery {
  @ApiProperty({ example: '2026-11', description: 'YYYY-MM, the exit month.' })
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month: string;

  @ApiPropertyOptional({ enum: SETTLEMENT_PAYMENT_STATES })
  @IsOptional()
  @IsIn(SETTLEMENT_PAYMENT_STATES, { message: 'Choose a valid state.' })
  state?: SettlementPaymentState;
}
