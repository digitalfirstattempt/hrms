import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the title or the text. A to Z by title; archived ones are left out. */
export class ListPoliciesQuery extends PaginationQuery {}
