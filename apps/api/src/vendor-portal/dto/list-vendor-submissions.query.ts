import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `q` matches the candidate's name, email or phone digits (at least 3). Only the signed-in
 * vendor's own, non-archived submissions are listed, newest first.
 */
export class ListVendorSubmissionsQuery extends PaginationQuery {}
