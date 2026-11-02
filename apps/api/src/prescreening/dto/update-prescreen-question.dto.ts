import { OmitType, PartialType } from '@nestjs/swagger';
import { CreatePrescreenQuestionDto } from './create-prescreen-question.dto.js';

/**
 * Every create field except the type, all optional: a missing field is left unchanged, `null`
 * clears the expected answer or the minimum. The type is fixed: answers already given were
 * checked against it.
 */
export class UpdatePrescreenQuestionDto extends PartialType(
  OmitType(CreatePrescreenQuestionDto, ['type'] as const),
  { skipNullProperties: false },
) {}
