import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { AssignLeadDto } from './dto/assign-lead.dto.js';
import { CreateLeadDto } from './dto/create-lead.dto.js';
import { ListLeadsQuery } from './dto/list-leads.query.js';
import { UpdateLeadDto } from './dto/update-lead.dto.js';
import { LeadsController } from './leads.controller.js';
import type { LeadsService, UploadedCsv } from './leads.service.js';

const deepa: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'TL',
  reportsToId: null,
};

const LEAD_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const REQUIREMENT_ID = '9e8d7c6b-5a49-4b38-8c27-16d5e4f3a2b1';

const reflector = new Reflector();

/** The roles a route answers to: its own `@Roles`, else the controller's. */
function rolesFor(route: keyof LeadsController): Role[] | undefined {
  return reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
    LeadsController.prototype[route],
    LeadsController,
  ]);
}

function makeService() {
  return {
    list: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    convert: vi.fn(),
    assign: vi.fn(),
    importCsv: vi.fn(),
  };
}

describe('LeadsController', () => {
  let service: ReturnType<typeof makeService>;

  function controller() {
    return new LeadsController(service as unknown as LeadsService);
  }

  beforeEach(() => {
    service = makeService();
  });

  it('limits every route to the leads NavItem roles', () => {
    const expected: Role[] = ['BOSS', 'MANAGER', 'TL'];
    for (const route of [
      'list',
      'importCsv',
      'findOne',
      'create',
      'update',
      'archive',
      'convert',
      'assign',
    ] as const) {
      expect(rolesFor(route)).toEqual(expected);
    }
  });

  it('list passes the caller and the query and returns the page', async () => {
    const page = { items: [], total: 0, page: 1, pageSize: 20 };
    const query = { source: 'REFERRAL', page: 1 } as ListLeadsQuery;
    service.list.mockResolvedValue(page);

    await expect(controller().list(deepa, query)).resolves.toBe(page);
    expect(service.list).toHaveBeenCalledWith(deepa, query);
  });

  it('importCsv passes the caller and the uploaded CSV to the service', async () => {
    const file: UploadedCsv = {
      originalname: 'leads.csv',
      size: 12,
      buffer: Buffer.from('name,phone\n'),
    };
    const summary = { added: 1, rejected: [] };
    service.importCsv.mockResolvedValue(summary);

    await expect(controller().importCsv(deepa, file)).resolves.toBe(summary);
    expect(service.importCsv).toHaveBeenCalledWith(deepa, file);
  });

  it('importCsv forwards a missing file so the service can reject it', async () => {
    const rejected = new Error('Choose a CSV file to import.');
    service.importCsv.mockRejectedValue(rejected);

    await expect(controller().importCsv(deepa, undefined)).rejects.toBe(
      rejected,
    );
    expect(service.importCsv).toHaveBeenCalledWith(deepa, undefined);
  });

  it('findOne passes the caller and the parsed id', async () => {
    const lead = { id: LEAD_ID, name: 'Deepa' };
    service.findOne.mockResolvedValue(lead);

    await expect(controller().findOne(deepa, LEAD_ID)).resolves.toBe(lead);
    expect(service.findOne).toHaveBeenCalledWith(deepa, LEAD_ID);
  });

  it('create passes the body and the caller, so the service owns the new lead', async () => {
    const body = {
      name: 'Deepa',
      phone: '+91 98765 43210',
      source: 'REFERRAL',
    } as unknown as CreateLeadDto;
    const created = { id: LEAD_ID, ownerId: deepa.id };
    service.create.mockResolvedValue(created);

    await expect(controller().create(deepa, body)).resolves.toBe(created);
    expect(service.create).toHaveBeenCalledWith(deepa, body);
  });

  it('update passes the caller, the id and the body', async () => {
    const body = { location: 'Chennai' } as unknown as UpdateLeadDto;
    const updated = { id: LEAD_ID, location: 'Chennai' };
    service.update.mockResolvedValue(updated);

    await expect(controller().update(deepa, LEAD_ID, body)).resolves.toBe(
      updated,
    );
    expect(service.update).toHaveBeenCalledWith(deepa, LEAD_ID, body);
  });

  it('archive passes the caller and the id', async () => {
    const archived = { id: LEAD_ID, archivedAt: '2026-11-03T00:00:00.000Z' };
    service.archive.mockResolvedValue(archived);

    await expect(controller().archive(deepa, LEAD_ID)).resolves.toBe(archived);
    expect(service.archive).toHaveBeenCalledWith(deepa, LEAD_ID);
  });

  it('convert passes the caller and the id and returns the lead', async () => {
    const converted = { id: LEAD_ID, status: 'CONVERTED' };
    service.convert.mockResolvedValue(converted);

    await expect(controller().convert(deepa, LEAD_ID)).resolves.toBe(converted);
    expect(service.convert).toHaveBeenCalledWith(deepa, LEAD_ID);
  });

  it('assign passes the caller, the id and the requirement and returns the result', async () => {
    const body = { requirementId: REQUIREMENT_ID } as unknown as AssignLeadDto;
    const assigned = { candidateId: LEAD_ID, requirementId: REQUIREMENT_ID };
    service.assign.mockResolvedValue(assigned);

    await expect(controller().assign(deepa, LEAD_ID, body)).resolves.toBe(
      assigned,
    );
    expect(service.assign).toHaveBeenCalledWith(deepa, LEAD_ID, body);
  });

  it('propagates a 409 from convert when the lead is already a candidate', async () => {
    const conflict = new Error('Already a candidate.');
    service.convert.mockRejectedValue(conflict);

    await expect(controller().convert(deepa, LEAD_ID)).rejects.toBe(conflict);
  });
});
