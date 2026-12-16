import { describeRoutes } from '../clients/route-metadata.helper-spec.js';
import { ListPermissionsQuery, SetPermissionDto } from './dto/permissions.dto.js';
import { PermissionsController } from './permissions.controller.js';

describeRoutes(PermissionsController, [
  {
    handler: 'mine',
    method: 'GET',
    path: 'permissions/me',
    // No @Roles: every signed-in person reads their own permissions.
    roles: undefined,
    args: ['user'],
    service: 'mine',
  },
  {
    handler: 'list',
    method: 'GET',
    path: 'permissions',
    roles: ['BOSS'],
    args: ['user', { query: ListPermissionsQuery }],
    service: 'list',
  },
  {
    handler: 'changes',
    method: 'GET',
    path: 'permissions/changes',
    roles: ['BOSS'],
    args: ['user', { query: ListPermissionsQuery }],
    service: 'changes',
  },
  {
    handler: 'set',
    method: 'PUT',
    path: 'permissions',
    code: 200,
    roles: ['BOSS'],
    args: ['user', { body: SetPermissionDto }],
    service: 'set',
  },
]);
