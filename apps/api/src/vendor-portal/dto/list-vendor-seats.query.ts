import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches a seat's name or email. Only the signed-in vendor's seats are listed. */
export class ListVendorSeatsQuery extends PaginationQuery {}
