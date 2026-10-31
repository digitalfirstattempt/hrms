import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /attendance/presence`: people in the caller's scope by name; `q` matches the name. */
export class PresenceQuery extends PaginationQuery {}
