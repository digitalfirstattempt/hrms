import { FEE_REVISION_NOTE_MAX } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** An approval; the note is optional. */
export class ApproveFeeRevisionDto {
  @ApiPropertyOptional({
    type: String,
    maxLength: FEE_REVISION_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(FEE_REVISION_NOTE_MAX)
  note?: string | null;
}

/** A rejection; the reason is required. */
export class RejectFeeRevisionDto {
  @ApiProperty({ maxLength: FEE_REVISION_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why this is rejected.' })
  @MaxLength(FEE_REVISION_NOTE_MAX)
  note: string;
}
