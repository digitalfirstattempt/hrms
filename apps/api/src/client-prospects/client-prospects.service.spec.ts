import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { ClientsService } from '../clients/clients.service.js';
import { clientProspectScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ClientProspectsService,
  prospectSearch,
  toProspectResponse,
} from './client-prospects.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const as = (role: Role, n = 1) => ({
  id: id(n),
  role,
  reportsToId: null,
  agencyId: AGENCY,
});
const BOSS = as('BOSS', 1);
const MANAGER = as('MANAGER', 2);
const TL = as('TL', 3);
const RECRUITER = as('RECRUITER', 4);
const PID = id(100);

const owner = { id: id(2), name: 'Deepa', role: 'MANAGER' as Role };
const prospectRow = (over: Record<string, unknown> = {}) => ({
  id: PID,
  company: 'Deepa Textiles',
  contactName: 'Deepa',
  email: null,
  phone: null,
  industry: 'Textiles',
  location: 'Pune',
  source: 'WEBSITE',
  notes: null,
  clientType: null,
  proposedPayoutBp: null,
  replacementRemarks: null,
  proposalDirection: null,
  followUpDate: null,
  stage: 'NEW',
  lostReason: null,
  owner,
  inquiryId: null,
  clientId: null,
  convertedAt: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  archivedAt: null,
  ...over,
});

const active = (over: Record<string, unknown> = {}) => ({
  id: PID,
  stage: 'NEW',
  clientId: null,
  ownerId: id(2),
  company: 'Deepa Textiles',
  industry: 'Textiles',
  location: 'Pune',
  clientType: null,
  contactName: null,
  email: null,
  phone: null,
  owner: { role: 'MANAGER' },
  ...over,
});

describe('prospectSearch', () => {
  it('searches company, contact and email only for a text query', () => {
    expect(prospectSearch('Acme')).toEqual({
      OR: [
        { company: { contains: 'Acme', mode: 'insensitive' } },
        { contactName: { contains: 'Acme', mode: 'insensitive' } },
        { email: { contains: 'Acme', mode: 'insensitive' } },
      ],
    });
  });

  it('adds a phone term with the digits of a plausible phone', () => {
    const { OR } = prospectSearch('98765 43210') as { OR: unknown[] };
    expect(OR).toHaveLength(4);
    expect(OR[3]).toEqual({ phone: { contains: '9876543210' } });
  });

  it('skips the phone term below three digits', () => {
    expect((prospectSearch('12') as { OR: unknown[] }).OR).toHaveLength(3);
  });

  it('keeps the phone term at exactly three digits, dashes included', () => {
    const { OR } = prospectSearch('1-2-3') as { OR: unknown[] };
    expect(OR[3]).toEqual({ phone: { contains: '123' } });
  });

  it('skips the phone term when letters are mixed in', () => {
    expect((prospectSearch('ab123') as { OR: unknown[] }).OR).toHaveLength(3);
  });
});

describe('toProspectResponse', () => {
  it('turns dates into day and ISO strings', () => {
    const out = toProspectResponse(
      prospectRow({
        followUpDate: new Date('2026-12-31T00:00:00Z'),
        convertedAt: new Date('2026-12-05T10:00:00Z'),
        archivedAt: new Date('2026-12-06T10:00:00Z'),
      }) as never,
    );
    expect(out.followUpDate).toBe('2026-12-31');
    expect(out.convertedAt).toBe('2026-12-05T10:00:00.000Z');
    expect(out.archivedAt).toBe('2026-12-06T10:00:00.000Z');
    expect(out.createdAt).toBe('2026-12-01T00:00:00.000Z');
  });

  it('keeps null dates null', () => {
    const out = toProspectResponse(prospectRow() as never);
    expect(out.followUpDate).toBeNull();
    expect(out.convertedAt).toBeNull();
    expect(out.archivedAt).toBeNull();
  });
});

describe('ClientProspectsService', () => {
  let findFirst: ReturnType<typeof vi.fn>;
  let findMany: ReturnType<typeof vi.fn>;
  let count: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let updateMany: ReturnType<typeof vi.fn>;
  let changeCreate: ReturnType<typeof vi.fn>;
  let clientCreate: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let service: ClientProspectsService;
  let tx: unknown;
  let contactCreate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    findFirst = vi.fn().mockResolvedValue(prospectRow());
    findMany = vi.fn().mockResolvedValue([prospectRow()]);
    count = vi.fn().mockResolvedValue(1);
    create = vi.fn().mockResolvedValue(prospectRow());
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    changeCreate = vi.fn().mockResolvedValue({});
    clientCreate = vi.fn().mockResolvedValue({ id: id(900) });
    contactCreate = vi.fn().mockResolvedValue({});
    tx = {
      clientContact: { create: contactCreate },
      clientProspect: { create, updateMany },
      clientProspectChange: { create: changeCreate },
    };
    transaction = vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => unknown)(tx)
        : Promise.all(arg as unknown[]),
    );
    const prisma = {
      clientProspect: { findFirst, findMany, count, updateMany },
      $transaction: transaction,
    } as unknown as PrismaService;
    service = new ClientProspectsService(prisma, {
      create: clientCreate,
    } as unknown as ClientsService);
  });

  describe('list', () => {
    const query = { page: 1, pageSize: 20 } as never;

    it('applies scope and archivedAt, and shares the where with count', async () => {
      await service.list(TL, query);
      const where = findMany.mock.calls[0]![0].where;
      expect(where).toEqual({
        AND: [{ agencyId: AGENCY, ownerId: TL.id }, { archivedAt: null }],
      });
      expect(count).toHaveBeenCalledWith({ where });
    });

    it('uses the Manager scope for a Manager', async () => {
      await service.list(MANAGER, query);
      expect(findMany.mock.calls[0]![0].where.AND[0]).toEqual(
        clientProspectScope(MANAGER),
      );
      expect(findMany.mock.calls[0]![0].where.AND[0].agencyId).toBe(AGENCY);
    });

    it('uses only the agency term for the Owner', async () => {
      await service.list(BOSS, query);
      expect(findMany.mock.calls[0]![0].where.AND[0]).toEqual({
        agencyId: AGENCY,
      });
    });

    it('adds stage, source and q filters when given', async () => {
      await service.list(BOSS, {
        page: 1,
        pageSize: 20,
        stage: 'WON',
        source: 'WEBSITE',
        q: 'Acme',
      } as never);
      const and = findMany.mock.calls[0]![0].where.AND;
      expect(and).toContainEqual({ stage: 'WON' });
      expect(and).toContainEqual({ source: 'WEBSITE' });
      expect(and).toContainEqual(prospectSearch('Acme'));
      expect(and).toHaveLength(5);
    });

    it('paginates, orders stably and maps the rows', async () => {
      const res = await service.list(BOSS, { page: 3, pageSize: 5 } as never);
      expect(findMany.mock.calls[0]![0]).toMatchObject({
        skip: 10,
        take: 5,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
      expect(res).toMatchObject({ total: 1, page: 3, pageSize: 5 });
      expect(res.items[0]!.createdAt).toBe('2026-12-01T00:00:00.000Z');
    });

    it('returns an empty page past the end without error', async () => {
      findMany.mockResolvedValue([]);
      count.mockResolvedValue(14);
      const res = await service.list(BOSS, { page: 9, pageSize: 20 } as never);
      expect(res).toEqual({ items: [], total: 14, page: 9, pageSize: 20 });
    });
  });

  describe('findOne', () => {
    it('reads by id under the caller scope', async () => {
      const res = await service.findOne(RECRUITER, PID);
      expect(findFirst.mock.calls[0]![0].where).toEqual({
        AND: [{ id: PID }, { agencyId: AGENCY, ownerId: RECRUITER.id }],
      });
      expect(res.id).toBe(PID);
    });

    it('is a 404 with the one sentence when missing or out of scope', async () => {
      findFirst.mockResolvedValue(null);
      const err = await service.findOne(RECRUITER, PID).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toBe('This prospect was not found.');
    });
  });

  describe('create', () => {
    it('stores the caller as owner and agency, with the first stage row', async () => {
      create.mockResolvedValue(prospectRow({ stage: 'NEW' }));
      await service.create(MANAGER, {
        company: 'Deepa Textiles',
        source: 'WEBSITE',
        followUpDate: '2026-12-01',
      } as never);
      expect(create.mock.calls[0]![0].data).toEqual({
        company: 'Deepa Textiles',
        source: 'WEBSITE',
        followUpDate: new Date('2026-12-01T00:00:00.000Z'),
        ownerId: MANAGER.id,
        agencyId: AGENCY,
      });
      expect(changeCreate).toHaveBeenCalledWith({
        data: { prospectId: PID, toStage: 'NEW', changedById: MANAGER.id },
      });
      expect(changeCreate.mock.calls[0]![0].data).not.toHaveProperty(
        'fromStage',
      );
    });

    it('never lets the body set the owner or agency', async () => {
      await service.create(MANAGER, {
        company: 'X',
        source: 'WEBSITE',
        ownerId: id(77),
        agencyId: id(78),
      } as never);
      const data = create.mock.calls[0]![0].data;
      expect(data.ownerId).toBe(MANAGER.id);
      expect(data.agencyId).toBe(AGENCY);
    });

    it('stores no date when the follow-up is missing or null', async () => {
      await service.create(MANAGER, {
        company: 'X',
        source: 'WEBSITE',
      } as never);
      expect(create.mock.calls[0]![0].data.followUpDate).toBeUndefined();
      await service.create(MANAGER, {
        company: 'X',
        source: 'WEBSITE',
        followUpDate: null,
      } as never);
      expect(create.mock.calls[1]![0].data.followUpDate).toBeNull();
    });

    it('runs both writes in one transaction', async () => {
      await service.create(MANAGER, {
        company: 'X',
        source: 'WEBSITE',
      } as never);
      expect(transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('update', () => {
    it('guards the write with id and archivedAt and converts the date', async () => {
      findFirst
        .mockResolvedValueOnce(active())
        .mockResolvedValueOnce(prospectRow());
      await service.update(MANAGER, PID, {
        followUpDate: '2026-12-06',
      } as never);
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: PID, archivedAt: null },
        data: { followUpDate: new Date('2026-12-06T00:00:00.000Z') },
      });
      expect(findFirst.mock.calls[0]![0].where).toEqual({
        AND: [{ id: PID }, clientProspectScope(MANAGER), { archivedAt: null }],
      });
    });

    it('leaves the follow-up out of the data when the body omits it', async () => {
      findFirst
        .mockResolvedValueOnce(active())
        .mockResolvedValueOnce(prospectRow());
      await service.update(MANAGER, PID, { notes: 'x' } as never);
      const data = updateMany.mock.calls[0]![0].data;
      expect(data.notes).toBe('x');
      expect(data.followUpDate).toBeUndefined();
    });

    it('clears the follow-up with null', async () => {
      findFirst
        .mockResolvedValueOnce(active())
        .mockResolvedValueOnce(prospectRow());
      await service.update(MANAGER, PID, { followUpDate: null } as never);
      expect(updateMany.mock.calls[0]![0].data.followUpDate).toBeNull();
    });

    it.each(['company', 'industry', 'location', 'clientType'])(
      'is a 409 when %s changes on a prospect that is already a client',
      async (field) => {
        findFirst.mockResolvedValue(active({ clientId: id(9) }));
        await expect(
          service.update(MANAGER, PID, { [field]: null } as never),
        ).rejects.toThrow(
          'This prospect is already a client, so its company details cannot change here.',
        );
        expect(updateMany).not.toHaveBeenCalled();
      },
    );

    it('still lets a converted prospect change other fields', async () => {
      findFirst
        .mockResolvedValueOnce(active({ clientId: id(9) }))
        .mockResolvedValueOnce(prospectRow());
      await service.update(MANAGER, PID, { notes: 'x' } as never);
      expect(updateMany.mock.calls[0]![0].data.notes).toBe('x');
    });

    it('is a 404 before writing when the prospect is missing or archived', async () => {
      findFirst.mockResolvedValue(null);
      await expect(
        service.update(MANAGER, PID, { notes: 'x' } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('is a 404 when the guarded write finds no row (lost race)', async () => {
      findFirst.mockResolvedValue(active());
      updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.update(MANAGER, PID, { notes: 'x' } as never),
      ).rejects.toThrow('This prospect was not found.');
      expect(findFirst).toHaveBeenCalledTimes(1);
    });
  });

  describe('archive', () => {
    it('writes archivedAt once under the guard and returns the prospect', async () => {
      findFirst
        .mockResolvedValueOnce(active())
        .mockResolvedValueOnce(prospectRow({ archivedAt: new Date() }));
      const res = await service.archive(MANAGER, PID);
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: PID, archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      });
      expect(res.archivedAt).toEqual(expect.any(String));
    });

    it('is a 404 for an already archived prospect, before any write', async () => {
      findFirst.mockResolvedValue(null);
      await expect(service.archive(MANAGER, PID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('is a 404 when it was archived between the read and the write', async () => {
      findFirst.mockResolvedValue(active());
      updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(MANAGER, PID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('move', () => {
    it('is a 400 when already at the stage, with no transaction', async () => {
      findFirst.mockResolvedValue(active({ stage: 'NEW' }));
      const err = await service
        .move(MANAGER, PID, { stage: 'NEW' } as never)
        .catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toBe('The prospect is already at this stage.');
      expect(transaction).not.toHaveBeenCalled();
    });

    it('is a 409 for a converted prospect, checked before the lost reason', async () => {
      findFirst.mockResolvedValue(active({ stage: 'WON', clientId: id(5) }));
      const err = await service
        .move(MANAGER, PID, { stage: 'LOST' } as never)
        .catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.message).toBe(
        'This prospect is already a client, so its stage stays Won.',
      );
    });

    it.each([undefined, null, ''])(
      'needs a reason to move to Lost (%s)',
      async (lostReason) => {
        findFirst.mockResolvedValue(active());
        const err = await service
          .move(MANAGER, PID, { stage: 'LOST', lostReason } as never)
          .catch((e) => e);
        expect(err).toBeInstanceOf(BadRequestException);
        expect(err.message).toBe('Say why the prospect was lost.');
        expect(transaction).not.toHaveBeenCalled();
      },
    );

    it('stores the reason on Lost and logs the move', async () => {
      findFirst
        .mockResolvedValueOnce(active())
        .mockResolvedValueOnce(prospectRow({ stage: 'LOST' }));
      await service.move(MANAGER, PID, {
        stage: 'LOST',
        lostReason: 'Price',
      } as never);
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: PID, archivedAt: null, clientId: null, stage: 'NEW' },
        data: { stage: 'LOST', lostReason: 'Price' },
      });
      expect(changeCreate).toHaveBeenCalledWith({
        data: {
          prospectId: PID,
          fromStage: 'NEW',
          toStage: 'LOST',
          changedById: MANAGER.id,
        },
      });
    });

    it('clears the lost reason for any other stage, even if one is sent', async () => {
      findFirst
        .mockResolvedValueOnce(active())
        .mockResolvedValueOnce(prospectRow({ stage: 'WON' }));
      await service.move(MANAGER, PID, {
        stage: 'WON',
        lostReason: 'stale',
      } as never);
      expect(updateMany.mock.calls[0]![0].data).toEqual({
        stage: 'WON',
        lostReason: null,
      });
    });

    it('is a 409 and logs nothing when another move won the guard', async () => {
      findFirst.mockResolvedValue(active());
      updateMany.mockResolvedValue({ count: 0 });
      const err = await service
        .move(MANAGER, PID, { stage: 'WON' } as never)
        .catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.message).toBe(
        'The prospect changed meanwhile. Reload and try again.',
      );
      expect(changeCreate).not.toHaveBeenCalled();
    });

    it('is a 404 for an out-of-scope prospect and writes nothing', async () => {
      findFirst.mockResolvedValue(null);
      await expect(
        service.move(RECRUITER, PID, { stage: 'WON' } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(updateMany).not.toHaveBeenCalled();
      expect(changeCreate).not.toHaveBeenCalled();
    });
  });

  describe('convert', () => {
    it('is a 400 unless the prospect is Won', async () => {
      findFirst.mockResolvedValue(active({ stage: 'NEGOTIATION' }));
      const err = await service.convert(BOSS, PID).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toBe(
        'Move the prospect to Won before making it a client.',
      );
      expect(clientCreate).not.toHaveBeenCalled();
    });

    it('is a 409 for a prospect that is already linked, before creating a client', async () => {
      findFirst.mockResolvedValue(active({ stage: 'WON', clientId: id(5) }));
      await expect(service.convert(BOSS, PID)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(clientCreate).not.toHaveBeenCalled();
    });

    it('is a 404 and creates nothing for an out-of-scope prospect', async () => {
      findFirst.mockResolvedValue(null);
      await expect(service.convert(RECRUITER, PID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(clientCreate).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('names the Manager owner as the client manager when the Owner converts', async () => {
      findFirst
        .mockResolvedValueOnce(
          active({ stage: 'WON', clientType: 'PERMANENT' }),
        )
        .mockResolvedValueOnce(prospectRow({ stage: 'WON' }));
      await service.convert(BOSS, PID);
      expect(clientCreate).toHaveBeenCalledWith(
        BOSS,
        {
          name: 'Deepa Textiles',
          industry: 'Textiles',
          city: 'Pune',
          serviceType: 'PERMANENT',
          managerId: id(2),
        },
        tx,
      );
    });

    it('sets no manager when the prospect owner is a Recruiter', async () => {
      findFirst
        .mockResolvedValueOnce(
          active({ stage: 'WON', owner: { role: 'RECRUITER' } }),
        )
        .mockResolvedValueOnce(prospectRow({ stage: 'WON' }));
      await service.convert(BOSS, PID);
      const payload = clientCreate.mock.calls[0]![1];
      expect(payload).not.toHaveProperty('managerId');
      expect(payload).not.toHaveProperty('serviceType');
    });

    it('sets no manager when a Manager converts', async () => {
      findFirst
        .mockResolvedValueOnce(active({ stage: 'WON' }))
        .mockResolvedValueOnce(prospectRow({ stage: 'WON' }));
      await service.convert(MANAGER, PID);
      expect(clientCreate.mock.calls[0]![1]).not.toHaveProperty('managerId');
      expect(clientCreate.mock.calls[0]![2]).toBe(tx);
    });

    it("makes the prospect's contact the client's primary contact, in the same transaction (T-2507)", async () => {
      findFirst
        .mockResolvedValueOnce(
          active({
            stage: 'WON',
            contactName: 'Deepa',
            email: 'deepa@example.com',
            phone: '9876543210',
          }),
        )
        .mockResolvedValueOnce(prospectRow({ stage: 'WON' }));
      await service.convert(MANAGER, PID);
      expect(contactCreate).toHaveBeenCalledWith({
        data: {
          clientId: id(900),
          name: 'Deepa',
          email: 'deepa@example.com',
          phone: '9876543210',
          isPrimary: true,
        },
      });
    });

    it('adds no contact when the prospect names none', async () => {
      findFirst
        .mockResolvedValueOnce(active({ stage: 'WON' }))
        .mockResolvedValueOnce(prospectRow({ stage: 'WON' }));
      await service.convert(MANAGER, PID);
      expect(contactCreate).not.toHaveBeenCalled();
    });

    it('links the client with a guarded write and returns the prospect', async () => {
      findFirst
        .mockResolvedValueOnce(active({ stage: 'WON' }))
        .mockResolvedValueOnce(
          prospectRow({ stage: 'WON', clientId: id(900) }),
        );
      const res = await service.convert(MANAGER, PID);
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: PID, archivedAt: null, clientId: null, stage: 'WON' },
        data: { clientId: id(900), convertedAt: expect.any(Date) },
      });
      expect(res.clientId).toBe(id(900));
    });

    it('is a 409 from inside the transaction when the link loses a race', async () => {
      findFirst.mockResolvedValue(active({ stage: 'WON' }));
      updateMany.mockResolvedValue({ count: 0 });
      const err = await service.convert(BOSS, PID).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.message).toBe('This prospect is already a client.');
      expect(findFirst).toHaveBeenCalledTimes(1);
    });
  });
});
