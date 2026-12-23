import { CUSTOM_FIELD_TYPES, type CustomFieldType } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/**
 * A candidate custom field as an applicant or a vendor fills it in (T-2511, D-22511): only fields with "Ask on application
 * forms" on. The hint, the roles and the required settings are staff's and never leave the agency.
 */
export class ApplicationFieldResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty({ enum: CUSTOM_FIELD_TYPES, enumName: 'CustomFieldType' })
  type: CustomFieldType;

  /** The choices of a `SELECT` or `MULTISELECT` field; empty for any other type. */
  @ApiProperty({ type: [String] })
  options: string[];
}
