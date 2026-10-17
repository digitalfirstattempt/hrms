import { ApiProperty } from '@nestjs/swagger';
import { IsDefined } from 'class-validator';

/**
 * `PUT /settings/app/:key`. The value's kind depends on the key, so the DTO only requires one;
 * `AppSettingsService.set` checks it against the key's definition and answers 400 with a sentence.
 */
export class UpdateAppSettingDto {
  @ApiProperty({
    description:
      'The new value: a boolean, a whole number or a string, by the key’s definition.',
    oneOf: [{ type: 'boolean' }, { type: 'number' }, { type: 'string' }],
  })
  @IsDefined({ message: 'Choose a value.' })
  value: unknown;
}
