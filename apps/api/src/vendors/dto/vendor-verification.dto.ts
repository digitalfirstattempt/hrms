import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  MAX_VENDOR_VERIFICATION_NOTE,
  VENDOR_VERIFICATION_STEPS,
  type VendorVerificationStep,
} from '@fa/shared';
import { trim, trimOrNull } from '../../common/text.js';

export const VERIFICATION_RESULTS = ['VERIFIED', 'FAILED'] as const;
export type VerificationResult = (typeof VERIFICATION_RESULTS)[number];

/** `POST /vendors/:id/verification/steps` (T-846, D-295): the decision on one step. A failure needs a note. */
export class DecideVendorStepDto {
  @ApiProperty({ enum: VENDOR_VERIFICATION_STEPS })
  @IsIn(VENDOR_VERIFICATION_STEPS, { message: 'Choose a verification step.' })
  step: VendorVerificationStep;

  @ApiProperty({ enum: VERIFICATION_RESULTS })
  @IsIn(VERIFICATION_RESULTS, { message: 'Choose verified or failed.' })
  result: VerificationResult;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_VENDOR_VERIFICATION_NOTE,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(MAX_VENDOR_VERIFICATION_NOTE, {
    message: `The note must be ${MAX_VENDOR_VERIFICATION_NOTE} characters or fewer.`,
  })
  note?: string | null;
}

/** `POST /vendors/:id/verification/approve` takes an optional note. */
export class ApproveVendorDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_VENDOR_VERIFICATION_NOTE,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(MAX_VENDOR_VERIFICATION_NOTE, {
    message: `The note must be ${MAX_VENDOR_VERIFICATION_NOTE} characters or fewer.`,
  })
  note?: string | null;
}

/** `POST /vendors/:id/verification/reject` and `/reopen` (T-846, D-295): the reason is logged. */
export class VendorVerificationReasonDto {
  @ApiProperty({ maxLength: MAX_VENDOR_VERIFICATION_NOTE })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a reason.' })
  @MaxLength(MAX_VENDOR_VERIFICATION_NOTE, {
    message: `The reason must be ${MAX_VENDOR_VERIFICATION_NOTE} characters or fewer.`,
  })
  reason: string;
}
