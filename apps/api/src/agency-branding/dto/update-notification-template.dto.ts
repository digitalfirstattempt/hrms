import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { TEMPLATE_BODY_MAX, TEMPLATE_SUBJECT_MAX } from '@fa/shared';
import { trim } from '../../common/text.js';

/**
 * `PUT /agency-branding/templates/:key` (T-827, D-691): the agency's subject and body for one mail. The
 * service checks that the subject is one line and that every `{{name}}` is one the mail fills in.
 */
export class UpdateNotificationTemplateDto {
  @ApiProperty({ maxLength: TEMPLATE_SUBJECT_MAX })
  @Transform(trim)
  @IsString({ message: 'Enter the subject.' })
  @IsNotEmpty({ message: 'Enter the subject.' })
  @MaxLength(TEMPLATE_SUBJECT_MAX, {
    message: `The subject can be at most ${TEMPLATE_SUBJECT_MAX} characters.`,
  })
  subject!: string;

  @ApiProperty({ maxLength: TEMPLATE_BODY_MAX })
  @Transform(trim)
  @IsString({ message: 'Enter the message.' })
  @IsNotEmpty({ message: 'Enter the message.' })
  @MaxLength(TEMPLATE_BODY_MAX, {
    message: `The message can be at most ${TEMPLATE_BODY_MAX} characters.`,
  })
  body!: string;
}
