import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateCustomFieldDto } from './create-custom-field.dto.js';

/** Every create field except the record kind and the type, all optional: a missing field is left unchanged. */
export class UpdateCustomFieldDto extends PartialType(
  OmitType(CreateCustomFieldDto, ['type', 'entity'] as const),
  { skipNullProperties: false },
) {}
