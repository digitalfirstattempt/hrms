import {
  ASSET_NOTES_MAX,
  ASSET_SERIAL_MAX,
  ASSET_TAG_MAX,
  ASSET_TYPES,
  type AssetType,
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
import { trimOrNull } from '../../common/text.js';

export class CreateAssetDto {
  @ApiProperty({ enum: ASSET_TYPES })
  @IsIn(ASSET_TYPES, { message: 'Choose what kind of asset this is.' })
  type: AssetType;

  /** The asset's own label (the sticker on the laptop). Stored upper-case; unique among live assets. */
  @ApiProperty({ example: 'LAP-0042', maxLength: ASSET_TAG_MAX })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'Enter the asset tag.' })
  @MaxLength(ASSET_TAG_MAX, {
    message: `The asset tag can be at most ${ASSET_TAG_MAX} characters.`,
  })
  tag: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: ASSET_SERIAL_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(ASSET_SERIAL_MAX, {
    message: `The serial number can be at most ${ASSET_SERIAL_MAX} characters.`,
  })
  serial?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: ASSET_NOTES_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(ASSET_NOTES_MAX, {
    message: `The notes can be at most ${ASSET_NOTES_MAX} characters.`,
  })
  notes?: string | null;
}
