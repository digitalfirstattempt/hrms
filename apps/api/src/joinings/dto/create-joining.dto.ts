import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_PAYOUT_PAISE } from '@fa/shared';
import { trimOrNull } from '../../common/text.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `POST /joinings`: the joining date for a selected candidate (T-305, D-037). */
export class CreateJoiningDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate from the pipeline.' })
  submissionId: string;

  /** `YYYY-MM-DD`, India date. */
  @ApiProperty({ example: '2026-11-03' })
  @Matches(DAY, { message: 'Enter the joining date as YYYY-MM-DD.' })
  @IsDateString({ strict: true }, { message: 'Enter a real joining date.' })
  joiningDate: string;

  /**
   * The offered annual CTC in integer paise (T-702, D-100). Needed before a candidate a vendor sent
   * can reach Joined when that vendor is paid a percentage of CTC. On an update a left-out field
   * keeps the stored value and `null` clears it.
   */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_PAYOUT_PAISE,
    example: 60000000,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the offered CTC in whole paise.' })
  @Min(1, { message: 'The offered CTC must be more than 0.' })
  @Max(MAX_PAYOUT_PAISE, { message: 'The offered CTC is too large.' })
  annualCtcPaise?: number | null;

  /**
   * The offered monthly take-home pay in integer paise (T-1797, D-2230). A client whose fee is a percentage of take-home
   * is billed from it. On an update a left-out field keeps the stored value and `null` clears it.
   */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_PAYOUT_PAISE,
    example: 4000000,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the offered take-home in whole paise.' })
  @Min(1, { message: 'The offered take-home must be more than 0.' })
  @Max(MAX_PAYOUT_PAISE, { message: 'The offered take-home is too large.' })
  monthlyTakeHomePaise?: number | null;

  /** The reason, kept in the change log. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the note to 500 characters.' })
  note?: string | null;
}
