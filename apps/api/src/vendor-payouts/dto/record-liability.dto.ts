import {
  MAX_LIABILITY_NOTE,
  VENDOR_LIABILITY_REASONS,
  type VendorLiabilityReason,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/**
 * `POST /vendor-payouts/:id/liabilities` (T-851, F-118, D-351): Accounts or the Owner records that a placed candidate
 * left (or the placement is to be replaced) inside the replacement period. The amount is never sent: the API works it
 * out from the payout and the period it was raised under.
 */
export class RecordLiabilityDto {
  @ApiProperty({ enum: VENDOR_LIABILITY_REASONS })
  @IsIn(VENDOR_LIABILITY_REASONS, {
    message: 'Choose why the vendor owes an adjustment.',
  })
  reason: VendorLiabilityReason;

  @ApiProperty({
    example: '2026-11-20',
    description: 'The day the candidate left, or the placement was replaced.',
  })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the day they left as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real day they left as YYYY-MM-DD.' },
  )
  droppedOn: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_LIABILITY_NOTE,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(MAX_LIABILITY_NOTE, {
    message: `The note can be at most ${MAX_LIABILITY_NOTE} characters.`,
  })
  note?: string | null;
}

/** Approving or recovering: an optional note. */
export class LiabilityNoteDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_LIABILITY_NOTE,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(MAX_LIABILITY_NOTE, {
    message: `The note can be at most ${MAX_LIABILITY_NOTE} characters.`,
  })
  note?: string | null;
}

/** `POST /vendor-payouts/liabilities/:id/net` (T-1080, D-932; partial since T-2303, D-22303): the due payout of the same vendor to take what fits of the claw-back from; the balance carries forward. */
export class NetClawbackDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose the payout to net it against.' })
  payoutId: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_LIABILITY_NOTE,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(MAX_LIABILITY_NOTE, {
    message: `The note can be at most ${MAX_LIABILITY_NOTE} characters.`,
  })
  note?: string | null;
}

/** Rejecting needs the reason, kept on the row and the audit event. */
export class RejectLiabilityDto {
  @ApiProperty({ maxLength: MAX_LIABILITY_NOTE })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason.' })
  @IsNotEmpty({ message: 'Give a reason.' })
  @MaxLength(MAX_LIABILITY_NOTE, {
    message: `The reason can be at most ${MAX_LIABILITY_NOTE} characters.`,
  })
  note: string;
}
