import {
  REJECTION_REASON_FEEDBACK_MAX,
  REJECTION_REASON_LABEL_MAX,
  REJECTION_VENDOR_STATUSES,
  type RejectionVendorStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** `POST /rejection-reasons` (T-882, F-149). Owner only. */
export class CreateRejectionReasonDto {
  /** What staff pick, e.g. "Salary expectation too high". Unique. */
  @ApiProperty({ maxLength: REJECTION_REASON_LABEL_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a name for the reason.' })
  @MaxLength(REJECTION_REASON_LABEL_MAX, {
    message: `Keep the name to ${REJECTION_REASON_LABEL_MAX} characters.`,
  })
  label: string;

  /** The sentence the vendor reads about its dropped candidate. */
  @ApiProperty({ maxLength: REJECTION_REASON_FEEDBACK_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter what the vendor is told.' })
  @MaxLength(REJECTION_REASON_FEEDBACK_MAX, {
    message: `Keep the vendor feedback to ${REJECTION_REASON_FEEDBACK_MAX} characters.`,
  })
  vendorFeedback: string;

  /** What the vendor portal shows as the status of a candidate dropped for this reason (T-1903, D-1736). Default Rejected. */
  @ApiPropertyOptional({ enum: REJECTION_VENDOR_STATUSES })
  @IsOptional()
  @IsIn(REJECTION_VENDOR_STATUSES, {
    message: 'Choose Rejected, Not interested or Dropped.',
  })
  vendorStatus?: RejectionVendorStatus;
}
