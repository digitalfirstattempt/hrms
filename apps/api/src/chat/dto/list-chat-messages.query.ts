import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the message text. Newest first; archived messages are left out. */
export class ListChatMessagesQuery extends PaginationQuery {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The other person of a direct conversation. Left out: the company channel.',
  })
  @IsOptional()
  @IsUUID(undefined, { message: 'Choose a valid person.' })
  peerId?: string;
}
