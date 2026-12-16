import { describeRoutes } from './route-metadata.helper-spec.js';
import { ClientContactsController } from './client-contacts.controller.js';
import { CreateClientContactDto } from './dto/create-client-contact.dto.js';
import { ListClientContactsQuery } from './dto/list-client-contacts.query.js';
import { UpdateClientContactDto } from './dto/update-client-contact.dto.js';

const user = 'user' as const;
const clientId = { param: 'clientId' };
const id = { param: 'id' };
const write = ['BOSS', 'MANAGER'];
const base = 'clients/:clientId/contacts';

describeRoutes(ClientContactsController, [
  {
    handler: 'list',
    method: 'GET',
    path: base,
    roles: ['BOSS', 'MANAGER', 'TL', 'ACCOUNTS'],
    args: [user, clientId, { query: ListClientContactsQuery }],
    service: 'list',
  },
  {
    handler: 'create',
    method: 'POST',
    path: base,
    roles: write,
    args: [user, clientId, { body: CreateClientContactDto }],
    service: 'create',
  },
  {
    handler: 'update',
    method: 'PATCH',
    path: `${base}/:id`,
    roles: write,
    args: [user, clientId, id, { body: UpdateClientContactDto }],
    service: 'update',
  },
  {
    handler: 'archive',
    method: 'POST',
    path: `${base}/:id/archive`,
    code: 200,
    roles: write,
    args: [user, clientId, id],
    service: 'archive',
  },
]);
