import { PartialType } from '@nestjs/swagger';
import { CreateEmployerContributionComponentDto } from './create-employer-contribution-component.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `skipNullProperties: false`
 * makes `null` fail on the required ones; `capPaise: null` removes the cap.
 */
export class UpdateEmployerContributionComponentDto extends PartialType(
  CreateEmployerContributionComponentDto,
  { skipNullProperties: false },
) {}
