import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateDeductionOverrideDto } from './create-deduction-override.dto.js';

/** `PATCH /deduction-overrides/:id`: the person and deduction never change; send the mode and rate you want. */
export class UpdateDeductionOverrideDto extends PartialType(
  OmitType(CreateDeductionOverrideDto, ['userId', 'componentId'] as const),
  { skipNullProperties: false },
) {}
