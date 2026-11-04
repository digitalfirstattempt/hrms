import {
  MAX_BROADCAST_MESSAGE,
  MAX_BROADCAST_VENDORS,
  VENDOR_BROADCAST_KINDS,
  type VendorBroadcastKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** A notice to chosen vendors about one job (T-890, D-300). The sender is the session user, never a field. */
export class CreateVendorBroadcastDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose the job.' })
  requirementId: string;

  @ApiProperty({ enum: VENDOR_BROADCAST_KINDS })
  @IsIn(VENDOR_BROADCAST_KINDS, {
    message: 'Choose new job, job updated or job closed.',
  })
  kind: VendorBroadcastKind;

  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: MAX_BROADCAST_VENDORS,
  })
  @IsArray({ message: 'Choose at least one vendor.' })
  @ArrayMinSize(1, { message: 'Choose at least one vendor.' })
  @ArrayMaxSize(MAX_BROADCAST_VENDORS, {
    message: `Choose at most ${MAX_BROADCAST_VENDORS} vendors.`,
  })
  @ArrayUnique({ message: 'Each vendor can be chosen once.' })
  @IsUUID('all', { each: true, message: 'Choose valid vendors.' })
  vendorIds: string[];

  @ApiPropertyOptional({
    type: String,
    maxLength: MAX_BROADCAST_MESSAGE,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(MAX_BROADCAST_MESSAGE, {
    message: `The message can be at most ${MAX_BROADCAST_MESSAGE} characters.`,
  })
  message?: string | null;
}
