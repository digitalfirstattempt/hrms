import { describeRoutes } from './route-metadata.helper-spec.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientCoversController } from './client-covers.controller.js';
import { CreateClientCoverDto } from './dto/client-cover.dto.js';

const user = 'user' as const;
const id = { param: 'id' };
const roles = ['BOSS', 'MANAGER'];

describeRoutes(ClientCoversController, [
  {
    handler: 'list',
    method: 'GET',
    path: 'clients/:id/covers',
    roles,
    args: [user, id, { query: PaginationQuery }],
    service: 'list',
  },
  {
    handler: 'create',
    method: 'POST',
    path: 'clients/:id/covers',
    roles,
    args: [user, id, { body: CreateClientCoverDto }],
    service: 'create',
  },
  {
    handler: 'cancel',
    method: 'POST',
    path: 'clients/:id/covers/:coverId/cancel',
    code: 200,
    roles,
    args: [user, id, { param: 'coverId' }],
    service: 'cancel',
  },
]);
