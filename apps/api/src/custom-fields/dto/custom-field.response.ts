import {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_HIDEABLE_ROLES,
  CUSTOM_FIELD_TYPES,
  type CustomFieldEntity,
  type CustomFieldHideableRole,
  type CustomFieldType,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A custom field definition (T-845, F-112, T-2419). A value is stored under `id` in a record's `customFields`. */
export class CustomFieldResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES, enumName: 'CustomFieldEntity' })
  entity: CustomFieldEntity;

  @ApiProperty()
  label: string;

  @ApiProperty({ enum: CUSTOM_FIELD_TYPES, enumName: 'CustomFieldType' })
  type: CustomFieldType;

  /** The choices of a `SELECT` or `MULTISELECT` field; empty for any other type. */
  @ApiProperty({ type: [String] })
  options: string[];

  @ApiProperty({ type: String, nullable: true })
  hint: string | null;

  /** Position in the record kind's form, 0 first. */
  @ApiProperty()
  sortOrder: number;

  /** The record cannot be saved without a value (enforced when the record is next saved, never on read). */
  @ApiProperty()
  required: boolean;

  /** Roles that do not see this field; only the Owner is told (everyone else gets `[]`: a hidden field is not listed at all). */
  @ApiProperty({
    enum: CUSTOM_FIELD_HIDEABLE_ROLES,
    enumName: 'CustomFieldHideableRole',
    isArray: true,
  })
  hiddenFromRoles: CustomFieldHideableRole[];

  /** Candidate fields only: a submission is refused until the candidate has a value (T-990, D-945). */
  @ApiProperty()
  requiredAtSubmission: boolean;

  /** Candidate fields only: asked on the public apply form and the vendor portal's submit form (T-2511, D-22511). */
  @ApiProperty()
  askOnApplicationForms: boolean;
}

export class CustomFieldPage implements Page<CustomFieldResponse> {
  @ApiProperty({ type: [CustomFieldResponse] })
  items: CustomFieldResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
