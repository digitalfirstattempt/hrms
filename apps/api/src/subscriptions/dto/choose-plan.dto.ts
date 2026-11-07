import { BILLING_INTERVALS, type BillingInterval } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';
import { trim } from '../../common/text.js';

/** `POST /subscription/subscribe` and `POST /subscription/change` (T-823, D-680). The Owner of the agency. */
export class ChoosePlanDto {
  @ApiProperty({ example: 'GROWTH', description: 'A plan `code`.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Choose a plan.' })
  planCode: string;

  @ApiProperty({ enum: BILLING_INTERVALS })
  @IsIn(BILLING_INTERVALS, { message: 'Choose monthly or yearly billing.' })
  interval: BillingInterval;
}
