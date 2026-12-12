import { describeRoutes } from './route-metadata.helper-spec.js';
import { FeeRevisionsController } from './fee-revisions.controller.js';
import { CreateFeeRevisionDto } from './dto/create-fee-revision.dto.js';
import {
  ApproveFeeRevisionDto,
  RejectFeeRevisionDto,
} from './dto/decide-fee-revision.dto.js';
import {
  FeeInForceQuery,
  ListFeeRevisionsQuery,
} from './dto/fee-revision.query.js';

const user = 'user' as const;
const clientId = { param: 'clientId' };
const id = { param: 'id' };
const read = ['BOSS', 'MANAGER', 'ACCOUNTS'];
const write = ['BOSS', 'MANAGER'];

describeRoutes(FeeRevisionsController, [
  {
    handler: 'list',
    method: 'GET',
    path: 'clients/:clientId/fee-revisions',
    roles: read,
    args: [user, clientId, { query: ListFeeRevisionsQuery }],
    service: 'list',
  },
  {
    handler: 'inForce',
    method: 'GET',
    path: 'clients/:clientId/fee-revisions/in-force',
    roles: read,
    args: [user, clientId, { query: FeeInForceQuery }],
    service: 'inForceFor',
    serviceArgs: ([u, c, q]) => [u, c, (q as { on?: unknown }).on],
  },
  {
    handler: 'request',
    method: 'POST',
    path: 'clients/:clientId/fee-revisions',
    roles: write,
    args: [user, clientId, { body: CreateFeeRevisionDto }],
    service: 'request',
  },
  {
    handler: 'approve',
    method: 'POST',
    path: 'clients/:clientId/fee-revisions/:id/approve',
    code: 200,
    roles: write,
    args: [user, clientId, id, { body: ApproveFeeRevisionDto }],
    service: 'approve',
  },
  {
    handler: 'reject',
    method: 'POST',
    path: 'clients/:clientId/fee-revisions/:id/reject',
    code: 200,
    roles: write,
    args: [user, clientId, id, { body: RejectFeeRevisionDto }],
    service: 'reject',
  },
  {
    handler: 'cancel',
    method: 'POST',
    path: 'clients/:clientId/fee-revisions/:id/cancel',
    code: 200,
    roles: write,
    args: [user, clientId, id],
    service: 'cancel',
  },
]);
