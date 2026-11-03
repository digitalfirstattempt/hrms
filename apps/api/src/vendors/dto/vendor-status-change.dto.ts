import { MAX_VENDOR_STATUS_REASON } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** Why a vendor is suspended or reinstated (T-854, D-168). Kept in the audit log. */
export class VendorStatusChangeDto {
  @ApiProperty({
    maxLength: MAX_VENDOR_STATUS_REASON,
    example: 'Submitted the same candidate twice.',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'Give a reason.' })
  @MaxLength(MAX_VENDOR_STATUS_REASON, {
    message: `The reason can be at most ${MAX_VENDOR_STATUS_REASON} characters.`,
  })
  reason: string;
}
