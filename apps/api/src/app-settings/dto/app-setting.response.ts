import { ApiProperty } from '@nestjs/swagger';

/** Who last set a setting. */
export class AppSettingUpdatedBy {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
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
