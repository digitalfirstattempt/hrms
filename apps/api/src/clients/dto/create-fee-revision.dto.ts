import { FEE_REVISION_NOTE_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { trim } from '../../common/text.js';
import { SetClientCommercialDto } from './set-client-commercial.dto.js';

/** A request to change a client's fee terms from `effectiveFrom` (T-895, D-336). The API checks the day is not in the past and the terms add up. */
export class CreateFeeRevisionDto extends SetClientCommercialDto {
  @ApiProperty({ type: String, format: 'date', example: '2026-12-01' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the effective date as YYYY-MM-DD.',
  })
  @IsISO8601({ strict: true }, { message: 'Enter a real effective date.' })
  effectiveFrom: string;

  @ApiProperty({
    example: 'Annual rate review agreed with the client.',
    maxLength: FEE_REVISION_NOTE_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why the rate changes.' })
  @MaxLength(FEE_REVISION_NOTE_MAX)
  reason: string;
}
