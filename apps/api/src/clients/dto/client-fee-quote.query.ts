import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class ClientFeeQuoteQuery {
  /** The candidate's annual CTC in paise. */
  @ApiProperty({ minimum: 1, maximum: 2 ** 31 - 1 })
  @Type(() => Number)
  @IsInt({ message: 'Enter the CTC in whole paise.' })
  @Min(1, { message: 'The CTC must be above zero.' })
  @Max(2 ** 31 - 1, { message: 'The CTC is too large.' })
  ctcPaise: number;
}
