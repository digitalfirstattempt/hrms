import { describeRoutes } from './route-metadata.helper-spec.js';
import { ClientEscalationsController } from './client-escalations.controller.js';
import { ListClientEscalationsQuery } from './dto/list-client-escalations.query.js';
import { RaiseClientEscalationDto } from './dto/raise-client-escalation.dto.js';
import { ResolveClientEscalationDto } from './dto/resolve-client-escalation.dto.js';

const user = 'user' as const;
const clientId = { param: 'clientId' };
const roles = ['BOSS', 'MANAGER'];
const base = 'clients/:clientId/escalations';

describeRoutes(ClientEscalationsController, [
  {
    handler: 'list',
    method: 'GET',
    path: base,
    roles,
    args: [user, clientId, { query: ListClientEscalationsQuery }],
    service: 'listForClient',
  },
  {
    handler: 'raise',
    method: 'POST',
    path: base,
    roles,
    args: [user, clientId, { body: RaiseClientEscalationDto }],
    service: 'raise',
  },
  {
    handler: 'resolve',
    method: 'POST',
    path: `${base}/:id/resolve`,
    code: 200,
    roles,
    args: [
      user,
      clientId,
      { param: 'id' },
      { body: ResolveClientEscalationDto },
    ],
    service: 'resolve',
  },
]);
