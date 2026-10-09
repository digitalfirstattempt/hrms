import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the title or the message. Newest first; archived ones are left out. */
export class ListAnnouncementsQuery extends PaginationQuery {}
