import { PartialType } from '@nestjs/swagger';
import { CreateDeductionComponentDto } from './create-deduction-component.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `skipNullProperties: false`
 * makes `null` fail on the required ones; `capPaise: null` removes the cap.
 */
export class UpdateDeductionComponentDto extends PartialType(
  CreateDeductionComponentDto,
  { skipNullProperties: false },
) {}
