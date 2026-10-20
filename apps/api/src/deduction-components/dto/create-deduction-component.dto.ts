import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min, ValidateIf } from 'class-validator';
import {
  CreatePayComponentDto,
  PAY_INT_MAX,
} from '../../common/pay-component/create-pay-component.dto.js';

/** `POST /deduction-components` (T-505, D-077). Owner only. Rules across fields are checked by the service. */
export class CreateDeductionComponentDto extends CreatePayComponentDto {
  /**
   * Yearly ceiling in paise per person (financial year, 1 April to 31 March), for statutory caps.
   * Leave out or null for none. Allowed on both kinds (T-753, D-079).
   */
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: 'The yearly cap must be a whole number of paise.' })
  @Min(1, { message: 'The yearly cap must be more than 0.' })
  @Max(PAY_INT_MAX, { message: 'The yearly cap is too large.' })
  yearlyCapPaise?: number | null;
}
