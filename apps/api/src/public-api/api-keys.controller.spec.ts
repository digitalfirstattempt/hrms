import { describeRoutes } from '../clients/route-metadata.helper-spec.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ApiKeysController } from './api-keys.controller.js';
import { CreateApiKeyDto } from './dto/create-api-key.dto.js';

describeRoutes(ApiKeysController, [
  {
    handler: 'list',
    method: 'GET',
    path: 'api-keys',
    roles: ['BOSS'],
    args: ['user', { query: PaginationQuery }],
    service: 'list',
  },
  {
    handler: 'create',
    method: 'POST',
    path: 'api-keys',
    roles: ['BOSS'],
    args: ['user', { body: CreateApiKeyDto }],
    service: 'create',
  },
  {
    handler: 'revoke',
    method: 'POST',
    path: 'api-keys/:id/revoke',
    code: 200,
    roles: ['BOSS'],
    args: ['user', { param: 'id' }],
    service: 'revoke',
  },
]);
