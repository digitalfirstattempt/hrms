import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { CHAT_MESSAGE_MAX } from '@fa/shared';
import { trim } from '../../common/text.js';

/** The sender is the session user; `peerId` picks a direct message, left out it goes to the company channel. */
export class SendChatMessageDto {
  @ApiProperty({
    maxLength: CHAT_MESSAGE_MAX,
    example: 'Is the Deepa Textiles JD final?',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Write a message.' })
  @MaxLength(CHAT_MESSAGE_MAX, {
    message: `Keep the message to ${CHAT_MESSAGE_MAX} characters or fewer.`,
  })
  body: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The person a direct message is for. Left out: the company channel.',
  })
  @IsOptional()
  @IsUUID(undefined, { message: 'Choose a valid person.' })
  peerId?: string;
}
