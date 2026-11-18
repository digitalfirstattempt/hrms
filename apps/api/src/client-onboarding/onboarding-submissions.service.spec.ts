import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ClientsService } from '../clients/clients.service.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { OnboardingSubmissionsService } from './onboarding-submissions.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MANAGER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(2),
  role: 'MANAGER' as const,
  reportsToId: id(1),
};
const NOW = new Date('2026-11-05T10:00:00Z');

const detail = {
  id: id(10),
  code: 3,
  status: 'PENDING' as const,
  companyName: 'Deepa Textiles',
  industry: null,
  gstin: null,
  address: null,
  city: 'Pune',
  state: null,
  createdAt: NOW,
  decidedAt: null,
  rejectionReason: null,
  clientId: null,
  decidedBy: null,
  contacts: [],
  documents: [
    {
      id: id(20),
      kind: 'OTHER' as const,
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 5,
      createdAt: NOW,
    },
  ],
};
const pending = {
  status: 'PENDING' as const,
  inviteId: id(30),
  companyName: 'Deepa Textiles',
  industry: 'Textiles',
  gstin: null,
  address: null,
  city: 'Pune',
  state: null,
  contacts: [
    {
      name: 'Deepa',
      designation: null,
      email: null,
      phone: null,
      isPrimary: true,
    },
  ],
};

describe('OnboardingSubmissionsService', () => {
  let findFirst: ReturnType<typeof vi.fn>;
  let findMany: ReturnType<typeof vi.fn>;
  let findUniqueOrThrow: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let eventCreate: ReturnType<typeof vi.fn>;
  let contactCreateMany: ReturnType<typeof vi.fn>;
  let docFindFirst: ReturnType<typeof vi.fn>;
  let clientsCreate: ReturnType<typeof vi.fn>;
  let storageRead: ReturnType<typeof vi.fn>;
  let rawCandidates: ReturnType<typeof vi.fn>;
  let clientFindMany: ReturnType<typeof vi.fn>;
  let service: OnboardingSubmissionsService;

  beforeEach(() => {
    findFirst = vi.fn().mockResolvedValue(detail);
    findMany = vi.fn().mockResolvedValue([
      {
        id: id(10),
        code: 3,
        status: 'PENDING',
        companyName: 'Deepa Textiles',
        city: null,
        createdAt: NOW,
        contacts: [],
        _count: { documents: 2 },
      },
    ]);
    findUniqueOrThrow = vi.fn().mockResolvedValue(pending);
    update = vi.fn().mockResolvedValue({});
    eventCreate = vi.fn().mockResolvedValue({});
    contactCreateMany = vi.fn().mockResolvedValue({ count: 1 });
    docFindFirst = vi.fn().mockResolvedValue({
      id: id(20),
      key: 'k.pdf',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
    });
    clientsCreate = vi.fn().mockResolvedValue({ id: id(40) });
    storageRead = vi.fn().mockResolvedValue({ stream: {}, size: 5 });
    rawCandidates = vi.fn().mockResolvedValue([]);
    clientFindMany = vi.fn().mockResolvedValue([]);
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      clientOnboardingSubmission: { findFirst, findUniqueOrThrow, update },
      clientOnboardingEvent: { create: eventCreate },
      clientContact: { createMany: contactCreateMany },
      clientOnboardingDocument: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $queryRaw: rawCandidates,
      client: { findMany: clientFindMany },
      clientOnboardingSubmission: {
        findFirst,
        findMany,
        count: vi.fn().mockResolvedValue(1),
      },
      clientOnboardingDocument: { findFirst: docFindFirst },
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: unknown) => unknown)(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    } as unknown as PrismaService;
    service = new OnboardingSubmissionsService(
      prisma,
      { create: clientsCreate } as unknown as ClientsService,
      { read: storageRead } as unknown as FileStorageService,
      {} as unknown as LimitsService,
    );
  });

  it('lists with the scope, a status filter and a code or name search', async () => {
    const page = await service.list(MANAGER, {
      page: 1,
      pageSize: 20,
      status: 'PENDING',
      q: 'ONB-0003',
    } as never);
    expect(page.items[0]).toMatchObject({
      code: 3,
      primaryContactName: null,
      documentCount: 2,
    });
    const where = findMany.mock.calls[0]![0].where;
    expect(where.AND[0]).toEqual({ invite: { createdById: MANAGER.id } });
    expect(where.AND[1]).toEqual({ status: 'PENDING' });
    expect(where.AND[2].OR).toContainEqual({ code: 3 });
    await service.list(MANAGER, { page: 1, pageSize: 20, q: 'pune' } as never);
    expect(findMany.mock.calls[1]![0].where.AND[2].OR).toHaveLength(2);
  });

  it('reads one with ISO dates, and 404s outside the scope', async () => {
    const res = await service.findOne(MANAGER, detail.id);
    expect(res.submittedAt).toBe(NOW.toISOString());
    expect(res.documents[0]).toMatchObject({ uploadedAt: NOW.toISOString() });
    findFirst.mockResolvedValueOnce(null);
    await expect(service.findOne(MANAGER, detail.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lists existing clients with the same GSTIN or name, read back through the client scope', async () => {
    findFirst.mockResolvedValueOnce({
      ...detail,
      companyName: '  deepa   TEXTILES ',
      gstin: '27AAPFU0939F1ZV',
    });
    rawCandidates.mockResolvedValueOnce([{ id: id(50) }, { id: id(51) }]);
    clientFindMany.mockResolvedValueOnce([
      {
        id: id(50),
        code: 7,
        name: 'Deepa Textiles',
        gstin: null,
        archivedAt: null,
      },
      {
        id: id(51),
        code: 8,
        name: 'Deepa Group',
        gstin: '27aapfu0939f1zv',
        archivedAt: NOW,
      },
    ]);
    const res = await service.findOne(MANAGER, detail.id);
    expect(res.matches).toEqual([
      {
        id: id(50),
        code: 7,
        name: 'Deepa Textiles',
        gstin: null,
        matchedOn: ['NAME'],
        archived: false,
      },
      {
        id: id(51),
        code: 8,
        name: 'Deepa Group',
        gstin: '27aapfu0939f1zv',
        matchedOn: ['GSTIN'],
        archived: true,
      },
    ]);
    expect(clientFindMany.mock.calls[0]![0].where.AND).toEqual([
      { id: { in: [id(50), id(51)] } },
      { managerId: MANAGER.id },
    ]);
  });

  it('drops a candidate the JS rule does not confirm, and flags a list cut at ten', async () => {
    findFirst.mockResolvedValueOnce({
      ...detail,
      companyName: 'Deepa Textiles',
    });
    rawCandidates.mockResolvedValueOnce([{ id: id(60) }]);
    clientFindMany.mockResolvedValueOnce([
      // SQL said yes (its lower() or white space rule can differ from JS), the JS comparison says no.
      {
        id: id(60),
        code: 1,
        name: 'Deepa Textilez',
        gstin: null,
        archivedAt: null,
      },
    ]);
    const none = await service.findOne(MANAGER, detail.id);
    expect(none).toMatchObject({ matches: [], matchesTruncated: false });

    rawCandidates.mockResolvedValueOnce([{ id: id(61) }]);
    clientFindMany.mockResolvedValueOnce(
      Array.from({ length: 11 }, (_, i) => ({
        id: id(100 + i),
        code: i + 1,
        name: 'Deepa Textiles',
        gstin: null,
        archivedAt: null,
      })),
    );
    const cut = await service.findOne(MANAGER, detail.id);
    expect(cut.matches).toHaveLength(10);
    expect(cut.matchesTruncated).toBe(true);
    expect(clientFindMany.mock.calls[1]![0].take).toBe(11);
  });

  it('skips the match lookup when nothing is a candidate, or the submission is decided', async () => {
    const none = await service.findOne(MANAGER, detail.id);
    expect(none.matches).toEqual([]);
    expect(clientFindMany).not.toHaveBeenCalled();
    findFirst.mockResolvedValueOnce({ ...detail, status: 'APPROVED' });
    const decided = await service.findOne(MANAGER, detail.id);
    expect(decided.matches).toEqual([]);
    expect(rawCandidates).toHaveBeenCalledTimes(1);
  });

  it('downloads through the scope, and 404s for a missing row or file', async () => {
    expect(await service.download(MANAGER, detail.id, id(20))).toMatchObject({
      fileName: 'a.pdf',
      sizeBytes: 5,
    });
    storageRead.mockResolvedValueOnce(null);
    await expect(
      service.download(MANAGER, detail.id, id(20)),
    ).rejects.toBeInstanceOf(NotFoundException);
    docFindFirst.mockResolvedValueOnce(null);
    await expect(
      service.download(MANAGER, detail.id, id(20)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('approves into a client and its contacts, then logs the decision', async () => {
    await service.approve(MANAGER, detail.id, { managerId: id(2) }, NOW);
    const [caller, dto, db] = clientsCreate.mock.calls[0]!;
    expect(caller).toBe(MANAGER);
    expect(dto).toMatchObject({
      name: 'Deepa Textiles',
      industry: 'Textiles',
      managerId: id(2),
    });
    expect(db).toBeDefined();
    expect(contactCreateMany.mock.calls[0]![0].data[0]).toMatchObject({
      clientId: id(40),
      name: 'Deepa',
      isPrimary: true,
    });
    expect(update.mock.calls[0]![0].data).toMatchObject({
      status: 'APPROVED',
      decidedById: MANAGER.id,
      clientId: id(40),
    });
    expect(eventCreate.mock.calls[0]![0].data).toMatchObject({
      kind: 'APPROVED',
      inviteId: id(30),
    });
  });

  it('leaves the manager out of the client when none was named', async () => {
    await service.approve(MANAGER, detail.id, {}, NOW);
    expect('managerId' in clientsCreate.mock.calls[0]![1]).toBe(false);
  });

  it('rejects with the reason and logs it', async () => {
    await service.reject(MANAGER, detail.id, { reason: 'No.' }, NOW);
    expect(update.mock.calls[0]![0].data).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'No.',
    });
    expect(eventCreate.mock.calls[0]![0].data).toMatchObject({
      kind: 'REJECTED',
      reason: 'No.',
    });
    expect(clientsCreate).not.toHaveBeenCalled();
  });

  it('answers 404 outside the scope and 409 once decided, writing nothing', async () => {
    findFirst.mockResolvedValueOnce(null);
    await expect(
      service.approve(MANAGER, detail.id, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    findUniqueOrThrow.mockResolvedValueOnce({ ...pending, status: 'REJECTED' });
    await expect(
      service.reject(MANAGER, detail.id, { reason: 'x' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(eventCreate).not.toHaveBeenCalled();
  });
});
