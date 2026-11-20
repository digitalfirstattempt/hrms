import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** Who last set a setting. */
export class AppSettingUpdatedBy {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One change of a setting, with the value before and after it (T-2154, NEW-013, D-22154c). */
export class AppSettingChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    description:
      'The value in force before the change (the default when it was never set).',
    oneOf: [{ type: 'boolean' }, { type: 'number' }, { type: 'string' }],
  })
  fromValue: boolean | number | string;

  @ApiProperty({
    oneOf: [{ type: 'boolean' }, { type: 'number' }, { type: 'string' }],
  })
  toValue: boolean | number | string;

  @ApiProperty({ type: AppSettingUpdatedBy })
  changedBy: AppSettingUpdatedBy;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class AppSettingChangePage implements Page<AppSettingChangeResponse> {
  @ApiProperty({ type: [AppSettingChangeResponse] })
  items: AppSettingChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/**
 * One setting in force (T-740, D-072). Its kind, label and default come from `APP_SETTINGS` in
 * `@fa/shared`, which the web app already has, so they are not repeated here. `updatedAt` and
 * `updatedBy` are null while the key is at its default.
 */
export class AppSettingResponse {
  @ApiProperty({ example: 'payslip.selfService' })
  key: string;

  @ApiProperty({
    description:
      'A boolean, a whole number or a string, by the key’s definition. The default when never set.',
    oneOf: [{ type: 'boolean' }, { type: 'number' }, { type: 'string' }],
  })
  value: boolean | number | string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;

  @ApiProperty({ type: AppSettingUpdatedBy, nullable: true })
  updatedBy: AppSettingUpdatedBy | null;
}
