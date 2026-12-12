import { describeRoutes } from './route-metadata.helper-spec.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientCustomFieldsController } from './client-custom-fields.controller.js';
import {
  ArchiveClientCustomFieldDto,
  CreateClientCustomFieldDto,
  UpdateClientCustomFieldDto,
} from './dto/client-custom-fields.dto.js';

const user = 'user' as const;
const clientId = { param: 'clientId' };
const id = { param: 'id' };
const roles = ['BOSS', 'MANAGER'];
const base = 'clients/:clientId/custom-submission-fields';

describeRoutes(ClientCustomFieldsController, [
  {
    handler: 'list',
    method: 'GET',
    path: base,
    roles,
    args: [user, clientId],
    service: 'list',
  },
  {
    handler: 'create',
    method: 'POST',
    path: base,
    roles,
    args: [user, clientId, { body: CreateClientCustomFieldDto }],
    service: 'create',
  },
  {
    handler: 'history',
    method: 'GET',
    path: `${base}/history`,
    roles,
    args: [user, clientId, { query: PaginationQuery }],
    service: 'edits',
  },
  {
    handler: 'update',
    method: 'PATCH',
    path: `${base}/:id`,
    roles,
    args: [user, clientId, id, { body: UpdateClientCustomFieldDto }],
    service: 'update',
  },
  {
    handler: 'archive',
    method: 'POST',
    path: `${base}/:id/archive`,
    code: 200,
    roles,
    args: [user, clientId, id, { body: ArchiveClientCustomFieldDto }],
    service: 'archive',
  },
]);
