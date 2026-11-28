import { CUSTOM_FIELD_ENTITIES, type CustomFieldEntity } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /custom-fields` (T-2419): one record kind's live fields. */
export class ListCustomFieldsQuery extends PaginationQuery {
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES, enumName: 'CustomFieldEntity' })
  @IsIn(CUSTOM_FIELD_ENTITIES, { message: 'Choose what the fields are for.' })
  entity: CustomFieldEntity;
}
