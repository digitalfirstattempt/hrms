import { describeRoutes } from '../clients/route-metadata.helper-spec.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { SetPlatformAdminDto } from './dto/platform-admin.dto.js';
import { PlatformAdminsController } from './platform-admins.controller.js';

describeRoutes(PlatformAdminsController, [
  {
    handler: 'list',
    method: 'GET',
    path: 'platform/admins',
    roles: ['BOSS'],
    args: ['user'],
    service: 'list',
  },
  {
    handler: 'changes',
    method: 'GET',
    path: 'platform/admins/changes',
    roles: ['BOSS'],
    args: ['user', { query: PaginationQuery }],
    service: 'changes',
  },
  {
    handler: 'set',
    method: 'PUT',
    path: 'platform/admins/:userId',
    roles: ['BOSS'],
    args: ['user', { param: 'userId' }, { body: SetPlatformAdminDto }],
    service: 'set',
  },
]);
