import { FEEDBACK_STATUSES, type FeedbackStatus } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the message or the author's name. Newest day first. */
export class ListFeedbackQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: FEEDBACK_STATUSES })
  @IsOptional()
  @IsIn(FEEDBACK_STATUSES, { message: 'Choose a valid review status.' })
  status?: FeedbackStatus;
}
