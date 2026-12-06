import { NotFoundException } from '@nestjs/common';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { clientWriteScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientSubmissionFieldsService } from './client-submission-fields.service.js';
import { lockClient } from './lock-client.js';

vi.mock('./lock-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lock-client.js')>()),
  lockClient: vi.fn(),
}));

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const MANAGER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'MANAGER' as const,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
};
const OWNER = { ...MANAGER, id: 'boss-1', role: 'BOSS' as const };

function setup(stored: unknown = ['resume']) {
  const db = {
    client: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ requiredSubmissionFields: stored, id: CLIENT }),
      update: vi.fn().mockResolvedValue({}),
    },
    clientSubmissionFieldEdit: {
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => unknown)(db)
        : Promise.all(arg as unknown[]),
    ),
  };
  const service = new ClientSubmissionFieldsService(
    db as unknown as PrismaService,
  );
  return { db, service };
}

beforeEach(() => {
  vi.mocked(lockClient).mockReset().mockResolvedValue(undefined);
});

describe('ClientSubmissionFieldsService.get', () => {
  it('answers the normalised fields of a client in scope', async () => {
    const { db, service } = setup(['resume', 'x', 'skills']);
    expect(await service.get(MANAGER, CLIENT)).toEqual({
      fields: ['skills', 'resume'],
    });
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientWriteScope(MANAGER)] },
      select: { requiredSubmissionFields: true },
    });
  });

  it('answers an empty list when none is stored', async () => {
    const { service } = setup([]);
    expect(await service.get(OWNER, CLIENT)).toEqual({ fields: [] });
  });

  it('is a 404 for a client out of scope or missing', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.get(MANAGER, CLIENT)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.get(MANAGER, CLIENT)).rejects.toThrow(
      'This client was not found.',
    );
  });

  it('scopes the Owner to their own agency and a Manager to their own clients', async () => {
    const { db, service } = setup();
    await service.get(OWNER, CLIENT);
    expect(db.client.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ id: CLIENT }, { agencyId: BOOTSTRAP_AGENCY_ID }],
        },
      }),
    );
    await service.get(MANAGER, CLIENT);
    expect(db.client.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: CLIENT }, { managerId: MANAGER.id }] },
      }),
    );
  });
});

describe('ClientSubmissionFieldsService.set', () => {
  it('locks the client, writes the new fields and one audit row in one transaction', async () => {
    const { db, service } = setup(['resume']);
    const out = await service.set(MANAGER, CLIENT, {
      fields: ['skills', 'resume', 'skills'],
      reason: 'Client asked',
    });
    expect(out).toEqual({ fields: ['skills', 'resume'] });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(lockClient).toHaveBeenCalledWith(db, CLIENT);
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientWriteScope(MANAGER)] },
      select: { requiredSubmissionFields: true },
    });
    expect(db.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: { requiredSubmissionFields: ['skills', 'resume'] },
    });
    expect(db.clientSubmissionFieldEdit.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        fromFields: ['resume'],
        toFields: ['skills', 'resume'],
        reason: 'Client asked',
        changedById: MANAGER.id,
      },
    });
  });

  it('stores a null reason when none is given, and the caller as the author', async () => {
    const { db, service } = setup([]);
    await service.set(OWNER, CLIENT, { fields: ['resume'] });
    expect(db.clientSubmissionFieldEdit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ reason: null, changedById: OWNER.id }),
    });
  });

  it('records clearing the list', async () => {
    const { db, service } = setup(['resume']);
    expect(await service.set(MANAGER, CLIENT, { fields: [] })).toEqual({
      fields: [],
    });
    expect(db.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: { requiredSubmissionFields: [] },
    });
  });

  it('writes nothing, but still answers, when the set did not change', async () => {
    const { db, service } = setup(['resume', 'skills']);
    expect(
      await service.set(MANAGER, CLIENT, { fields: ['resume', 'skills'] }),
    ).toEqual({ fields: ['skills', 'resume'] });
    expect(db.client.update).not.toHaveBeenCalled();
    expect(db.clientSubmissionFieldEdit.create).not.toHaveBeenCalled();
  });

  it('is a 404 and writes nothing for a client out of scope', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.set(MANAGER, CLIENT, { fields: ['resume'] }),
    ).rejects.toThrow('This client was not found.');
    expect(db.client.update).not.toHaveBeenCalled();
    expect(db.clientSubmissionFieldEdit.create).not.toHaveBeenCalled();
  });

  it('is a 404 when the lock finds the client archived or gone', async () => {
    const { db, service } = setup();
    vi.mocked(lockClient).mockRejectedValue(
      new NotFoundException('This client was not found.'),
    );
    await expect(
      service.set(MANAGER, CLIENT, { fields: ['resume'] }),
    ).rejects.toThrow(NotFoundException);
    expect(db.client.update).not.toHaveBeenCalled();
  });
});

describe('ClientSubmissionFieldsService.edits', () => {
  const query = { page: 3, pageSize: 5 };

  it('pages newest first with a stable tie-break and the same where for the count', async () => {
    const { db, service } = setup();
    db.clientSubmissionFieldEdit.findMany.mockResolvedValue([
      {
        id: 'e1',
        fromFields: [],
        toFields: ['resume'],
        reason: null,
        changedBy: { id: 'u1', name: 'Deepa' },
        createdAt: new Date('2026-12-06T04:30:00.000Z'),
      },
    ]);
    db.clientSubmissionFieldEdit.count.mockResolvedValue(11);
    const out = await service.edits(MANAGER, CLIENT, query);
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientWriteScope(MANAGER)] },
      select: { id: true },
    });
    expect(db.clientSubmissionFieldEdit.findMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
      select: {
        id: true,
        fromFields: true,
        toFields: true,
        reason: true,
        changedBy: { select: { id: true, name: true } },
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 10,
      take: 5,
    });
    expect(db.clientSubmissionFieldEdit.count).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
    });
    expect(out).toEqual({
      items: [
        {
          id: 'e1',
          fromFields: [],
          toFields: ['resume'],
          reason: null,
          changedBy: { id: 'u1', name: 'Deepa' },
          createdAt: '2026-12-06T04:30:00.000Z',
        },
      ],
      total: 11,
      page: 3,
      pageSize: 5,
    });
  });

  it('answers no items and the true total past the last page', async () => {
    const { db, service } = setup();
    db.clientSubmissionFieldEdit.count.mockResolvedValue(12);
    expect(
      await service.edits(MANAGER, CLIENT, { page: 9, pageSize: 5 }),
    ).toEqual({ items: [], total: 12, page: 9, pageSize: 5 });
  });

  it('is a 404 out of scope and reads no edits', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.edits(MANAGER, CLIENT, query)).rejects.toThrow(
      NotFoundException,
    );
    expect(db.clientSubmissionFieldEdit.findMany).not.toHaveBeenCalled();
    expect(db.clientSubmissionFieldEdit.count).not.toHaveBeenCalled();
  });
});

describe('ClientSubmissionFieldsService more cases (r2-06 round 2)', () => {
  const TL = {
    ...MANAGER,
    id: 'tl-1',
    role: 'TL' as const,
    reportsToId: MANAGER.id,
  };
  const OTHER_AGENCY_OWNER = { ...OWNER, agencyId: 'agency-2' };

  it('locks the client before it reads the client', async () => {
    const { db, service } = setup(['resume']);
    await service.set(MANAGER, CLIENT, { fields: ['skills'] });
    expect(lockClient).toHaveBeenCalledWith(db, CLIENT);
    expect(vi.mocked(lockClient).mock.invocationCallOrder[0]).toBeLessThan(
      db.client.findFirst.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('answers a Manager of another client with a 404 and writes no row', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.set(MANAGER, CLIENT, { fields: ['resume'], reason: 'x' }),
    ).rejects.toThrow('This client was not found.');
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, { managerId: MANAGER.id }] },
      select: { requiredSubmissionFields: true },
    });
    expect(db.client.update).not.toHaveBeenCalled();
    expect(db.clientSubmissionFieldEdit.create).not.toHaveBeenCalled();
  });

  it('matches a TL by their own id only, never by the manager they report to', async () => {
    const { db, service } = setup();
    await service.get(TL, CLIENT);
    const where = db.client.findFirst.mock.calls[0]?.[0].where;
    expect(where).toEqual({ AND: [{ id: CLIENT }, { managerId: TL.id }] });
    expect(JSON.stringify(where)).not.toContain(MANAGER.id);
  });

  it('scopes the Owner write to their own agency', async () => {
    const { db, service } = setup();
    await service.set(OTHER_AGENCY_OWNER, CLIENT, { fields: ['resume'] });
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientWriteScope(OTHER_AGENCY_OWNER)] },
      select: { requiredSubmissionFields: true },
    });
    expect(JSON.stringify(clientWriteScope(OTHER_AGENCY_OWNER))).toContain(
      'agency-2',
    );
  });

  it('writes nothing when only the order and duplicates differ from what is stored', async () => {
    const { db, service } = setup(['resume', 'skills']);
    const out = await service.set(MANAGER, CLIENT, {
      fields: ['skills', 'resume', 'skills'],
    });
    expect(out.fields).toEqual(['skills', 'resume']);
    expect(db.client.update).not.toHaveBeenCalled();
    expect(db.clientSubmissionFieldEdit.create).not.toHaveBeenCalled();
  });

  it('drops a value outside the allow-list before it is stored or audited', async () => {
    const { db, service } = setup([]);
    const out = await service.set(MANAGER, CLIENT, {
      fields: ['not-a-field', 'resume'],
    });
    expect(out.fields).toEqual(['resume']);
    expect(db.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: { requiredSubmissionFields: ['resume'] },
    });
    expect(db.clientSubmissionFieldEdit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromFields: [], toFields: ['resume'] }),
    });
  });

  it('a list of only unknown values against an empty stored list is no change', async () => {
    const { db, service } = setup([]);
    expect(await service.set(MANAGER, CLIENT, { fields: ['nope'] })).toEqual({
      fields: [],
    });
    expect(db.client.update).not.toHaveBeenCalled();
  });

  it('an Owner of another agency reads no edit rows', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.edits(OTHER_AGENCY_OWNER, CLIENT, { page: 1, pageSize: 10 }),
    ).rejects.toThrow(NotFoundException);
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientWriteScope(OTHER_AGENCY_OWNER)] },
      select: { id: true },
    });
    expect(db.clientSubmissionFieldEdit.findMany).not.toHaveBeenCalled();
  });

  it('get is a 404 for an Owner of another agency', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.get(OTHER_AGENCY_OWNER, CLIENT)).rejects.toThrow(
      'This client was not found.',
    );
  });
});
