import { PartialType } from '@nestjs/swagger';
import { CreateEarningComponentDto } from './create-earning-component.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `skipNullProperties: false`
 * makes `null` fail on the required ones; `capPaise: null` removes the cap.
 */
export class UpdateEarningComponentDto extends PartialType(
  CreateEarningComponentDto,
  { skipNullProperties: false },
) {}
