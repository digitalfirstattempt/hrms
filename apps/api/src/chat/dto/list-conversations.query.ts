import { OmitType } from '@nestjs/swagger';
import { PaginationQuery } from '../../common/pagination.query.js';

/** Direct conversations, the one with the newest message first. No search: the person picker finds people. */
export class ListConversationsQuery extends OmitType(PaginationQuery, [
  'q',
] as const) {}
