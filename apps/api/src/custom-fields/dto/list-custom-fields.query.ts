import { CUSTOM_FIELD_ENTITIES, type CustomFieldEntity } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /custom-fields` (T-2419): one record kind's live fields, or its archived ones. */
export class ListCustomFieldsQuery extends PaginationQuery {
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES, enumName: 'CustomFieldEntity' })
  @IsIn(CUSTOM_FIELD_ENTITIES, { message: 'Choose what the fields are for.' })
  entity: CustomFieldEntity;

  @ApiPropertyOptional({
    description: 'true lists the archived fields instead; Owner only.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  archived?: boolean;
}
