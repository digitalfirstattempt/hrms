import {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELDS_MAX_PER_ENTITY,
  type CustomFieldEntity,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsUUID,
} from 'class-validator';

/** `POST /custom-fields/reorder` (T-2419): the new order of one record kind's live fields. Owner only. */
export class ReorderCustomFieldsDto {
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES, enumName: 'CustomFieldEntity' })
  @IsIn(CUSTOM_FIELD_ENTITIES, { message: 'Choose what the fields are for.' })
  entity: CustomFieldEntity;

  /** Every live field of the record kind, each once, first to last. */
  @ApiProperty({
    type: [String],
    format: 'uuid',
    maxItems: CUSTOM_FIELDS_MAX_PER_ENTITY,
  })
  @IsArray({ message: 'Send the fields as a list.' })
  @ArrayMaxSize(CUSTOM_FIELDS_MAX_PER_ENTITY, {
    message: `Send at most ${CUSTOM_FIELDS_MAX_PER_ENTITY} fields.`,
  })
  @ArrayUnique({ message: 'List each field once.' })
  @IsUUID('all', { each: true, message: 'Each field must be an id.' })
  ids: string[];
}
