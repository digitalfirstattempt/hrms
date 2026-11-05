import {
  INTEGRATION_NAME_MAX,
  INTEGRATION_URL_MAX,
  WEBHOOK_EVENTS,
  type WebhookEvent,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** `POST /integrations` (T-872, F-139). Owner only. The address rules (https, public host) are the service's, with a sentence. */
export class CreateIntegrationDto {
  @ApiProperty({ maxLength: INTEGRATION_NAME_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a name for the integration.' })
  @MaxLength(INTEGRATION_NAME_MAX, {
    message: `Keep the name to ${INTEGRATION_NAME_MAX} characters.`,
  })
  name: string;

  @ApiProperty({
    maxLength: INTEGRATION_URL_MAX,
    example: 'https://example.com/hooks/fa',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the address to send events to.' })
  @MaxLength(INTEGRATION_URL_MAX, { message: 'That address is too long.' })
  targetUrl: string;

  @ApiProperty({ enum: WEBHOOK_EVENTS, isArray: true })
  @IsArray({ message: 'Choose at least one event.' })
  @ArrayMinSize(1, { message: 'Choose at least one event.' })
  @ArrayUnique({ message: 'Choose each event once.' })
  @IsIn(WEBHOOK_EVENTS, { each: true, message: 'Choose events from the list.' })
  events: WebhookEvent[];
}
