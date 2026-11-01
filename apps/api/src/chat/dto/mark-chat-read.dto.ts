import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

/** "I have read this conversation up to this message." The conversation is `peerId`, or the company channel when left out. */
export class MarkChatReadDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The newest message the caller has seen in the conversation.',
  })
  @IsUUID(undefined, { message: 'Choose a valid message.' })
  messageId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The other person of a direct conversation. Left out: the company channel.',
  })
  @IsOptional()
  @IsUUID(undefined, { message: 'Choose a valid person.' })
  peerId?: string;
}
