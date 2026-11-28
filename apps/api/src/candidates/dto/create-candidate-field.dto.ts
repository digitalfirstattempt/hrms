import { OmitType } from '@nestjs/swagger';
import { CreateCustomFieldDto } from '../../custom-fields/dto/create-custom-field.dto.js';

/** `POST /candidate-fields` (T-845, F-112): `POST /custom-fields` for candidates, so no `entity` (T-2419, D-22407). Owner only. */
export class CreateCandidateFieldDto extends OmitType(CreateCustomFieldDto, [
  'entity',
] as const) {}
