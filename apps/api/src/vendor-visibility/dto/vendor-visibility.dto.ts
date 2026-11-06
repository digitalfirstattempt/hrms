import {
  MAX_VISIBILITY_REASON,
  VENDOR_VISIBILITY_MODES,
  type VendorVisibilityMode,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Clears an override. `vendorId` left out = the job-wide one. The reason is kept in the log. */
export class ClearVisibilityOverrideDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'The vendor the override is for; leave out for the whole job.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid vendor.' })
  vendorId?: string;

  @ApiProperty({ maxLength: MAX_VISIBILITY_REASON })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason.' })
  @MaxLength(MAX_VISIBILITY_REASON, {
    message: `The reason can be at most ${MAX_VISIBILITY_REASON} characters.`,
  })
  reason: string;
}

/** Sets or changes an override on a published job (T-883, D-361). */
export class SetVisibilityOverrideDto extends ClearVisibilityOverrideDto {
  @ApiProperty({ enum: VENDOR_VISIBILITY_MODES })
  @IsIn(VENDOR_VISIBILITY_MODES, { message: 'Choose show now or hold back.' })
  mode: VendorVisibilityMode;
}

/** The vendor overrides of one job, paged; the filters of `PaginationQuery` (`q` is not used). */
export class VisibilityOverridesQuery extends PaginationQuery {}

/** The vendors ranked by success rate, with their tier under the rule. */
export class VendorRankingQuery extends PaginationQuery {}
