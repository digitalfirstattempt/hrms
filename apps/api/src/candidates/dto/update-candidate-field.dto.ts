import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateCandidateFieldDto } from './create-candidate-field.dto.js';

/** Every create field except the type, all optional: a missing field is left unchanged. */
export class UpdateCandidateFieldDto extends PartialType(
  OmitType(CreateCandidateFieldDto, ['type'] as const),
  { skipNullProperties: false },
) {}
