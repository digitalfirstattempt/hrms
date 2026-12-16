import { describeRoutes } from './route-metadata.helper-spec.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientsController } from './clients.controller.js';
import { CreateClientDto } from './dto/create-client.dto.js';
import { DecideClientApprovalDto } from './dto/decide-client-approval.dto.js';
import { ListClientsQuery } from './dto/list-clients.query.js';
import { UpdateClientDto } from './dto/update-client.dto.js';

const user = 'user' as const;
const id = { param: 'id' };

describeRoutes(ClientsController, [
  {
    handler: 'list',
    method: 'GET',
    path: 'clients',
    permission: { module: 'clients', action: 'view' },
    args: [user, { query: ListClientsQuery }],
    service: 'list',
  },
  {
    handler: 'findOne',
    method: 'GET',
    path: 'clients/:id',
    permission: { module: 'clients', action: 'view' },
    args: [user, id],
    service: 'findOne',
  },
  {
    handler: 'changes',
    method: 'GET',
    path: 'clients/:id/changes',
    permission: { module: 'clients', action: 'view' },
    args: [user, id, { query: PaginationQuery }],
    service: 'changes',
  },
  {
    handler: 'feeEdits',
    method: 'GET',
    path: 'clients/:id/fee-edits',
    permission: { module: 'clients', action: 'view' },
    args: [user, id, { query: PaginationQuery }],
    service: 'feeEdits',
  },
  {
    handler: 'commercialEdits',
    method: 'GET',
    path: 'clients/:id/commercial-edits',
    permission: { module: 'clients', action: 'view' },
    args: [user, id, { query: PaginationQuery }],
    service: 'commercialEdits',
  },
  {
    handler: 'approvalChanges',
    method: 'GET',
    path: 'clients/:id/approval-changes',
    permission: { module: 'clients', action: 'view' },
    args: [user, id, { query: PaginationQuery }],
    service: 'approvalChanges',
  },
  {
    handler: 'decideApproval',
    method: 'POST',
    path: 'clients/:id/approval',
    code: 200,
    permission: { module: 'clients', action: 'approve' },
    args: [user, id, { body: DecideClientApprovalDto }],
    service: 'decideApproval',
  },
  {
    handler: 'create',
    method: 'POST',
    path: 'clients',
    permission: { module: 'clients', action: 'create' },
    args: [user, { body: CreateClientDto }],
    service: 'create',
  },
  {
    handler: 'update',
    method: 'PATCH',
    path: 'clients/:id',
    permission: { module: 'clients', action: 'edit' },
    args: [user, id, { body: UpdateClientDto }],
    service: 'update',
  },
  {
    handler: 'archive',
    method: 'POST',
    path: 'clients/:id/archive',
    code: 200,
    permission: { module: 'clients', action: 'delete' },
    args: [user, id],
    service: 'archive',
  },
]);
