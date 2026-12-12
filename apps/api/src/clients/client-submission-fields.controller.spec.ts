import { describeRoutes } from './route-metadata.helper-spec.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientSubmissionFieldsController } from './client-submission-fields.controller.js';
import { SetClientSubmissionFieldsDto } from './dto/client-submission-fields.dto.js';

const user = 'user' as const;
const clientId = { param: 'clientId' };
const roles = ['BOSS', 'MANAGER'];
const base = 'clients/:clientId/submission-fields';

describeRoutes(ClientSubmissionFieldsController, [
  {
    handler: 'get',
    method: 'GET',
    path: base,
    roles,
    args: [user, clientId],
    service: 'get',
  },
  {
    handler: 'set',
    method: 'PUT',
    path: base,
    roles,
    args: [user, clientId, { body: SetClientSubmissionFieldsDto }],
    service: 'set',
  },
  {
    handler: 'history',
    method: 'GET',
    path: `${base}/history`,
    roles,
    args: [user, clientId, { query: PaginationQuery }],
    service: 'edits',
  },
]);
