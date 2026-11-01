import { TAX_REGIMES, type TaxRegime } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /tax/people`: `q` searches name and email. */
export class TaxPeopleQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: TAX_REGIMES })
  @IsOptional()
  @IsIn(TAX_REGIMES, { message: 'Choose the new or the old regime.' })
  regime?: TaxRegime;
}
