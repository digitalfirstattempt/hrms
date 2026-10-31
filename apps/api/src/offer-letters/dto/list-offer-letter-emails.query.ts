import { OmitType } from '@nestjs/swagger';
import { PaginationQuery } from '../../common/pagination.query.js';

/** A letter version's mail history, latest first: a page and a page size, no search. */
export class ListOfferLetterEmailsQuery extends OmitType(PaginationQuery, [
  'q',
] as const) {}
