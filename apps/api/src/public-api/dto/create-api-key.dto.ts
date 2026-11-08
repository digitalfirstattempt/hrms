import { API_KEY_NAME_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

/** `POST /api-keys` (T-1571, D-1100). Owner only. */
export class CreateApiKeyDto {
  @ApiProperty({ maxLength: API_KEY_NAME_MAX, example: 'Careers site' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a name for the key.' })
  @MaxLength(API_KEY_NAME_MAX, {
    message: `Keep the name to ${API_KEY_NAME_MAX} characters.`,
  })
  name: string;
}
