import { TAX_REGIMES, type TaxRegime } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

/** `PATCH /tax/people/:userId` (T-751, D-TBD): the regime this person's salary is taxed under. */
export class UpdateTaxPersonDto {
  @ApiProperty({ enum: TAX_REGIMES })
  @IsIn(TAX_REGIMES, { message: 'Choose the new or the old regime.' })
  regime: TaxRegime;
}
