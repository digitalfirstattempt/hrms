import { ASSET_TYPES, type AssetType } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the tag or the serial number. Archived assets are never listed. */
export class ListAssetsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: ASSET_TYPES })
  @IsOptional()
  @IsIn(ASSET_TYPES, { message: 'Choose a valid asset type.' })
  type?: AssetType;

  @ApiPropertyOptional({
    description:
      'true lists only assets nobody holds now; false only assets someone holds.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'available must be true or false.' })
  available?: boolean;
}
