import { UpdateCustomFieldDto } from '../../custom-fields/dto/update-custom-field.dto.js';

/** `PATCH /candidate-fields/:id`: the same body as `PATCH /custom-fields/:id`. */
export class UpdateCandidateFieldDto extends UpdateCustomFieldDto {}
