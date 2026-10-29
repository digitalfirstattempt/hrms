import { OmitType } from '@nestjs/swagger';
import { PaginationQuery } from '../../common/pagination.query.js';

/** An invoice's mail history, latest first: a page and a page size, no search. */
export class ListInvoiceEmailsQuery extends OmitType(PaginationQuery, [
  'q',
] as const) {}
