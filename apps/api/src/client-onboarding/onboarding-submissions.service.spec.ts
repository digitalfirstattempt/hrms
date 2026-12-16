import { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  Logger,
  BadGatewayException,
  NotFoundException,
} from '@nestjs/common';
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

describe('OnboardingSubmissionsService rules', () => {
  const OWNER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(1),
    role: 'BOSS' as const,
    reportsToId: null,
  };
  const pdf = (n: number, createdAt = NOW) => ({
    key: `agreement-${n}.pdf`,
    fileName: `agreement-${n}.pdf`,
    sizeBytes: 3,
    createdAt,
  });

  type Fn = ReturnType<typeof vi.fn>;
  let docsFindMany: Fn;
  let storage: { read: Fn; write: Fn; newKey: Fn; remove: Fn };
  let limits: { assertWithin: Fn };
  let tx: Record<string, unknown>;
  let txFindFirst: Fn;
  let txUpdate: Fn;
  let agreementCreate: Fn;
  let agreementVersionCreate: Fn;
  let certCreate: Fn;
  let clientsCreate: Fn;
  let rawCandidates: Fn;
  let clientFindMany: Fn;
  let submissionFindMany: Fn;
  let submissionCount: Fn;
  let docFindFirst: Fn;
  let service: OnboardingSubmissionsService;
  let keyCounter: number;

  beforeEach(() => {
    keyCounter = 0;
    docsFindMany = vi.fn().mockResolvedValue([]);
    storage = {
      read: vi.fn().mockImplementation(async () => ({
        stream: Readable.from([Buffer.from('abc')]),
        size: 3,
      })),
      write: vi.fn().mockResolvedValue(undefined),
      newKey: vi.fn().mockImplementation((ext: string) => {
        keyCounter += 1;
        return `new-${keyCounter}${ext}`;
      }),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
    txFindFirst = vi.fn().mockResolvedValue(detail);
    txUpdate = vi.fn().mockResolvedValue({});
    agreementCreate = vi.fn().mockResolvedValue({ id: id(70) });
    agreementVersionCreate = vi.fn().mockResolvedValue({});
    certCreate = vi.fn().mockResolvedValue({});
    clientsCreate = vi.fn().mockResolvedValue({ id: id(40) });
    rawCandidates = vi.fn().mockResolvedValue([]);
    clientFindMany = vi.fn().mockResolvedValue([]);
    submissionFindMany = vi.fn().mockResolvedValue([]);
    submissionCount = vi.fn().mockResolvedValue(0);
    docFindFirst = vi.fn();
    tx = {
      $queryRaw: rawCandidates,
      client: { findMany: clientFindMany },
      clientOnboardingSubmission: {
        findFirst: txFindFirst,
        findUniqueOrThrow: vi.fn().mockResolvedValue(pending),
        update: txUpdate,
      },
      clientOnboardingEvent: { create: vi.fn().mockResolvedValue({}) },
      clientContact: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      clientOnboardingDocument: { findMany: docsFindMany },
      clientAgreement: { create: agreementCreate },
      clientAgreementVersion: { create: agreementVersionCreate },
      clientGstCertificate: { create: certCreate },
    };
    const prisma = {
      $queryRaw: rawCandidates,
      client: { findMany: clientFindMany },
      clientOnboardingSubmission: {
        findFirst: txFindFirst,
        findMany: submissionFindMany,
        count: submissionCount,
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
      storage as unknown as FileStorageService,
      limits as unknown as LimitsService,
    );
  });

  /** Docs by kind: the approval reads AGREEMENT first, then GST_CERTIFICATE. */
  const docsByKind = (byKind: Record<string, unknown[]>) =>
    docsFindMany.mockImplementation(
      async (args: { where: { kind?: string } }) =>
        byKind[args.where.kind ?? ''] ?? [],
    );

  describe('list', () => {
    it('adds no status and no search term when neither is given', async () => {
      await service.list(OWNER, { page: 1, pageSize: 20 } as never);
      const where = submissionFindMany.mock.calls[0]![0].where;
      expect(where.AND).toEqual([{ invite: expect.anything() }, {}, {}]);
      expect(submissionCount).toHaveBeenCalledWith({ where });
    });

    it.each([
      ['ONB-0007', 7],
      ['onb 7', 7],
      ['7', 7],
      ['ONB 0003', 3],
      ['123456789', 123456789],
    ])('reads %s as the code %i', async (q, code) => {
      await service.list(OWNER, { page: 1, pageSize: 20, q } as never);
      expect(
        submissionFindMany.mock.calls[0]![0].where.AND[2].OR,
      ).toContainEqual({ code });
    });

    it.each(['Acme', '1234567890', 'ONB-', 'ONB-1x'])(
      'adds no code term for %s',
      async (q) => {
        await service.list(OWNER, { page: 1, pageSize: 20, q } as never);
        const or = submissionFindMany.mock.calls[0]![0].where.AND[2].OR;
        expect(or).toHaveLength(2);
        expect(or[0]).toEqual({
          companyName: { contains: q, mode: 'insensitive' },
        });
      },
    );

    it('orders newest first and pages from the query, with a primary contact name', async () => {
      submissionFindMany.mockResolvedValue([
        {
          id: id(10),
          code: 3,
          status: 'PENDING',
          companyName: 'Deepa Textiles',
          city: 'Pune',
          createdAt: NOW,
          contacts: [{ name: 'Deepa' }],
          _count: { documents: 0 },
        },
      ]);
      const page = await service.list(OWNER, { page: 3, pageSize: 5 } as never);
      expect(submissionFindMany.mock.calls[0]![0]).toMatchObject({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 10,
        take: 5,
      });
      expect(page.items[0]?.primaryContactName).toBe('Deepa');
      expect(page).toMatchObject({ page: 3, pageSize: 5 });
    });
  });

  describe('findOne', () => {
    it('looks the id up through the scope and 404s with the submission sentence', async () => {
      txFindFirst.mockResolvedValueOnce(null);
      await expect(service.findOne(OWNER, id(10))).rejects.toThrow(
        'This submission was not found.',
      );
      expect(txFindFirst.mock.calls[0]![0].where).toEqual({
        AND: [{ id: id(10) }, { invite: expect.anything() }],
      });
    });

    it.each(['REJECTED', 'APPROVED'] as const)(
      'looks for no matches in a %s submission',
      async (status) => {
        txFindFirst.mockResolvedValueOnce({
          ...detail,
          status,
          gstin: '27AAPFU0939F1ZV',
        });
        const res = await service.findOne(OWNER, id(10));
        expect(res).toMatchObject({ matches: [], matchesTruncated: false });
        expect(rawCandidates).not.toHaveBeenCalled();
      },
    );
  });

  describe('matches', () => {
    it('reads candidate ids in the caller agency only, binding the agency, name and GSTIN', async () => {
      txFindFirst.mockResolvedValueOnce({
        ...detail,
        companyName: ' Deepa   Textiles ',
        gstin: ' 27aapfu0939f1zv ',
      });
      await service.findOne(OWNER, id(10));
      const [strings, ...values] = rawCandidates.mock.calls[0]! as [
        string[],
        ...unknown[],
      ];
      expect(strings.join('?')).toContain('"agencyId" =');
      expect(values).toEqual([
        OWNER.agencyId,
        'deepa textiles',
        '27AAPFU0939F1ZV',
        '27AAPFU0939F1ZV',
      ]);
    });

    it('binds a null GSTIN when the submission has none, so only the name matches', async () => {
      txFindFirst.mockResolvedValueOnce({ ...detail, gstin: null });
      rawCandidates.mockResolvedValueOnce([{ id: id(50) }]);
      clientFindMany.mockResolvedValueOnce([
        {
          id: id(50),
          code: 1,
          name: 'Deepa Textiles',
          gstin: '27AAPFU0939F1ZV',
          archivedAt: null,
        },
      ]);
      const res = await service.findOne(OWNER, id(10));
      const values = rawCandidates.mock.calls[0]!.slice(1);
      expect(values.slice(-2)).toEqual([null, null]);
      expect(res.matches[0]?.matchedOn).toEqual(['NAME']);
    });

    it('reports GSTIN first, then NAME, when both are the same', async () => {
      txFindFirst.mockResolvedValueOnce({
        ...detail,
        gstin: '27AAPFU0939F1ZV',
      });
      rawCandidates.mockResolvedValueOnce([{ id: id(50) }]);
      clientFindMany.mockResolvedValueOnce([
        {
          id: id(50),
          code: 1,
          name: 'deepa  textiles',
          gstin: '27aapfu0939f1zv',
          archivedAt: null,
        },
      ]);
      const res = await service.findOne(OWNER, id(10));
      expect(res.matches[0]?.matchedOn).toEqual(['GSTIN', 'NAME']);
    });

    it('does not flag exactly ten matches as cut, and reads them through the Owner scope', async () => {
      rawCandidates.mockResolvedValueOnce([{ id: id(50) }]);
      clientFindMany.mockResolvedValueOnce(
        Array.from({ length: 10 }, (_, i) => ({
          id: id(100 + i),
          code: i + 1,
          name: 'Deepa Textiles',
          gstin: null,
          archivedAt: null,
        })),
      );
      const res = await service.findOne(OWNER, id(10));
      expect(res.matches).toHaveLength(10);
      expect(res.matchesTruncated).toBe(false);
      expect(clientFindMany.mock.calls[0]![0].where.AND[1]).toEqual({
        agencyId: OWNER.agencyId,
      });
      expect(clientFindMany.mock.calls[0]![0].orderBy).toEqual([
        { code: 'asc' },
      ]);
    });
  });

  describe('download', () => {
    it('finds the file through the submission scope and returns its stream, name, type and size', async () => {
      docFindFirst.mockResolvedValue({
        id: id(20),
        key: 'k.pdf',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
      });
      storage.read.mockResolvedValueOnce({ stream: 'S', size: 2048 });
      await expect(service.download(OWNER, id(10), id(20))).resolves.toEqual({
        stream: 'S',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
      });
      expect(docFindFirst.mock.calls[0]![0].where).toEqual({
        id: id(20),
        submission: { AND: [{ id: id(10) }, { invite: expect.anything() }] },
      });
    });

    it('is 404 with no storage read when the document is outside the scope', async () => {
      docFindFirst.mockResolvedValue(null);
      await expect(service.download(OWNER, id(10), id(20))).rejects.toThrow(
        'This document was not found.',
      );
      expect(storage.read).not.toHaveBeenCalled();
    });

    it('is 404 and logs the document id when the file is gone from storage', async () => {
      docFindFirst.mockResolvedValue({
        id: id(20),
        key: 'k.pdf',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
      });
      storage.read.mockResolvedValueOnce(null);
      const log = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      await expect(
        service.download(OWNER, id(10), id(20)),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(log).toHaveBeenCalledWith(expect.stringContaining(id(20)));
      log.mockRestore();
    });
  });

  describe('approve', () => {
    it('is 409 on a decided submission and creates no client', async () => {
      (
        tx.clientOnboardingSubmission as { findUniqueOrThrow: Fn }
      ).findUniqueOrThrow.mockResolvedValueOnce({
        ...pending,
        status: 'APPROVED',
      });
      await expect(service.approve(OWNER, id(10), {}, NOW)).rejects.toThrow(
        'This submission has already been decided.',
      );
      expect(clientsCreate).not.toHaveBeenCalled();
      expect(txUpdate).not.toHaveBeenCalled();
    });

    it('passes the first location only when the submission has a city', async () => {
      await service.approve(OWNER, id(10), {}, NOW);
      expect(clientsCreate.mock.calls[0]![1].locations).toEqual([
        { city: 'Pune', state: null, address: null },
      ]);
      const noCity = { ...pending, city: null };
      (
        tx.clientOnboardingSubmission as { findUniqueOrThrow: Fn }
      ).findUniqueOrThrow.mockResolvedValueOnce(noCity);
      await service.approve(OWNER, id(10), {}, NOW);
      expect('locations' in clientsCreate.mock.calls[1]![1]).toBe(false);
    });

    it('is 400 when the agreement is asked for but there is no PDF, and writes no file', async () => {
      await expect(
        service.approve(OWNER, id(10), { copyAgreement: true }, NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(storage.write).not.toHaveBeenCalled();
      expect(agreementCreate).not.toHaveBeenCalled();
      expect(docsFindMany.mock.calls[0]![0].where).toEqual({
        submissionId: id(10),
        kind: 'AGREEMENT',
        mimeType: 'application/pdf',
      });
    });

    it('copies two PDF agreements as versions 1 and 2 of one draft MSA under new keys', async () => {
      docsByKind({ AGREEMENT: [pdf(1), pdf(2)] });
      const res = await service.approve(
        OWNER,
        id(10),
        { copyAgreement: true },
        NOW,
      );
      expect(res.id).toBe(id(10));
      expect(limits.assertWithin).toHaveBeenCalledWith(
        tx,
        OWNER.agencyId,
        'STORAGE_BYTES',
        6,
      );
      expect(agreementCreate).toHaveBeenCalledWith({
        data: {
          clientId: id(40),
          kind: 'MSA',
          title: 'Agreement from onboarding',
          status: 'DRAFT',
          effectiveOn: new Date('2026-11-05'),
        },
        select: { id: true },
      });
      expect(storage.newKey).toHaveBeenCalledWith('.pdf');
      expect(agreementVersionCreate.mock.calls.map((c) => c[0].data)).toEqual([
        {
          agreementId: id(70),
          version: 1,
          fileKey: 'new-1.pdf',
          fileName: 'agreement-1.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 3,
          uploadedById: OWNER.id,
        },
        {
          agreementId: id(70),
          version: 2,
          fileKey: 'new-2.pdf',
          fileName: 'agreement-2.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 3,
          uploadedById: OWNER.id,
        },
      ]);
      expect(storage.write).toHaveBeenCalledTimes(2);
      expect(docsFindMany.mock.calls[0]![0].orderBy).toEqual([
        { createdAt: 'asc' },
        { id: 'asc' },
      ]);
    });

    it('dates the agreement by the India day, not the UTC day', async () => {
      docsByKind({ AGREEMENT: [pdf(1)] });
      await service.approve(
        OWNER,
        id(10),
        { copyAgreement: true },
        new Date('2026-12-31T20:00:00Z'),
      );
      expect(agreementCreate.mock.calls[0]![0].data.effectiveOn).toEqual(
        new Date('2027-01-01'),
      );
    });

    it('stops before any copy when the storage limit is passed', async () => {
      docsByKind({ AGREEMENT: [pdf(1)] });
      limits.assertWithin.mockRejectedValueOnce(new ConflictException('Full.'));
      await expect(
        service.approve(OWNER, id(10), { copyAgreement: true }, NOW),
      ).rejects.toThrow('Full.');
      expect(agreementCreate).not.toHaveBeenCalled();
      expect(storage.write).not.toHaveBeenCalled();
    });

    it('removes the copies made so far when a later agreement file is missing', async () => {
      docsByKind({ AGREEMENT: [pdf(1), pdf(2)] });
      storage.read
        .mockResolvedValueOnce({
          stream: Readable.from([Buffer.from('abc')]),
          size: 3,
        })
        .mockResolvedValueOnce(null);
      const log = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      await expect(
        service.approve(OWNER, id(10), { copyAgreement: true }, NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('agreement-2.pdf'),
      );
      expect(storage.remove).toHaveBeenCalledTimes(1);
      expect(storage.remove).toHaveBeenCalledWith('new-1.pdf');
      expect(txUpdate).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('copies GST certificates with their own mime type and extension, oldest first', async () => {
      docsByKind({
        GST_CERTIFICATE: [
          {
            key: 'a.png',
            fileName: 'gst-a.png',
            mimeType: 'image/png',
            sizeBytes: 3,
          },
          {
            key: 'b.pdf',
            fileName: 'gst-b.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 3,
          },
        ],
      });
      await service.approve(OWNER, id(10), {}, NOW);
      expect(storage.newKey.mock.calls).toEqual([['.png'], ['.pdf']]);
      expect(certCreate.mock.calls.map((c) => c[0].data)).toEqual([
        {
          clientId: id(40),
          version: 1,
          fileKey: 'new-1.png',
          fileName: 'gst-a.png',
          mimeType: 'image/png',
          sizeBytes: 3,
          uploadedById: OWNER.id,
        },
        {
          clientId: id(40),
          version: 2,
          fileKey: 'new-2.pdf',
          fileName: 'gst-b.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 3,
          uploadedById: OWNER.id,
        },
      ]);
      expect(limits.assertWithin).toHaveBeenCalledWith(
        tx,
        OWNER.agencyId,
        'STORAGE_BYTES',
        6,
      );
    });

    it('copies nothing and checks no limit when no GST certificate was uploaded', async () => {
      await service.approve(OWNER, id(10), {}, NOW);
      expect(certCreate).not.toHaveBeenCalled();
      expect(limits.assertWithin).not.toHaveBeenCalled();
      expect(storage.write).not.toHaveBeenCalled();
    });

    it('is 404 when a GST certificate file is missing, and removes the copies already made', async () => {
      docsByKind({
        GST_CERTIFICATE: [
          { key: 'a.png', fileName: 'a', mimeType: 'image/png', sizeBytes: 3 },
          { key: 'b.png', fileName: 'b', mimeType: 'image/png', sizeBytes: 3 },
        ],
      });
      storage.read
        .mockResolvedValueOnce({
          stream: Readable.from([Buffer.from('abc')]),
          size: 3,
        })
        .mockResolvedValueOnce(null);
      const log = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      await expect(
        service.approve(OWNER, id(10), {}, NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(storage.remove).toHaveBeenCalledWith('new-1.png');
      log.mockRestore();
    });

    it('is 502 and leaves no partial state when the first agreement file cannot be read', async () => {
      docsByKind({ AGREEMENT: [pdf(1), pdf(2)] });
      storage.read.mockRejectedValueOnce(new Error('EIO /secret/path'));
      const log = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      const err = await service
        .approve(OWNER, id(10), { copyAgreement: true }, NOW)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadGatewayException);
      expect((err as Error).message).not.toContain('secret');
      expect(storage.write).not.toHaveBeenCalled();
      expect(storage.remove).not.toHaveBeenCalled();
      expect(txUpdate).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('is 502 and removes earlier and half-written copies when a later GST file fails to write', async () => {
      docsByKind({
        GST_CERTIFICATE: [
          { key: 'a.png', fileName: 'a', mimeType: 'image/png', sizeBytes: 3 },
          { key: 'b.png', fileName: 'b', mimeType: 'image/png', sizeBytes: 3 },
        ],
      });
      storage.read.mockImplementation(async () => ({
        stream: Readable.from([Buffer.from('abc')]),
        size: 3,
      }));
      storage.write
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('disk full'));
      const log = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      await expect(
        service.approve(OWNER, id(10), {}, NOW),
      ).rejects.toBeInstanceOf(BadGatewayException);
      expect(storage.remove.mock.calls.map((c) => c[0]).sort()).toEqual([
        'new-1.png',
        'new-2.png',
      ]);
      expect(txUpdate).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('removes every copied file and rethrows the original error when the decision write fails', async () => {
      docsByKind({ AGREEMENT: [pdf(1), pdf(2)] });
      const boom = new Error('database down');
      txUpdate.mockRejectedValueOnce(boom);
      await expect(
        service.approve(OWNER, id(10), { copyAgreement: true }, NOW),
      ).rejects.toBe(boom);
      expect(storage.remove.mock.calls.map((c) => c[0]).sort()).toEqual([
        'new-1.pdf',
        'new-2.pdf',
      ]);
    });

    it('logs a failed cleanup as a warning and still throws the original error', async () => {
      docsByKind({ AGREEMENT: [pdf(1)] });
      const boom = new Error('database down');
      txUpdate.mockRejectedValueOnce(boom);
      storage.remove.mockRejectedValueOnce(new Error('disk gone'));
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      await expect(
        service.approve(OWNER, id(10), { copyAgreement: true }, NOW),
      ).rejects.toBe(boom);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('new-1.pdf'));
      warn.mockRestore();
    });
  });

  describe('reject', () => {
    it('writes the reason, the decider and the time with the REJECTED event', async () => {
      await service.reject(OWNER, id(10), { reason: 'Not a fit.' }, NOW);
      expect(txUpdate).toHaveBeenCalledWith({
        where: { id: id(10) },
        data: {
          status: 'REJECTED',
          decidedById: OWNER.id,
          decidedAt: NOW,
          rejectionReason: 'Not a fit.',
        },
      });
      expect(
        (tx.clientOnboardingEvent as { create: Fn }).create,
      ).toHaveBeenCalledWith({
        data: {
          inviteId: id(30),
          submissionId: id(10),
          kind: 'REJECTED',
          reason: 'Not a fit.',
          changedById: OWNER.id,
        },
      });
    });

    it('is 404 outside the scope and takes no lock', async () => {
      txFindFirst.mockResolvedValueOnce(null);
      await expect(
        service.reject(OWNER, id(10), { reason: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect((tx as { $queryRaw: Fn }).$queryRaw).not.toHaveBeenCalled();
    });
  });
});

describe('OnboardingSubmissionsService extra rules (r2-22)', () => {
  const AGENCY = '00000000-0000-4000-8000-000000000001';
  const OWNER = {
    agencyId: AGENCY,
    id: id(1),
    role: 'BOSS' as const,
    reportsToId: null,
  };
  type Fn = ReturnType<typeof vi.fn>;
  let submissionFindFirst: Fn;
  let submissionFindMany: Fn;
  let submissionCount: Fn;
  let submissionUpdate: Fn;
  let docsFindMany: Fn;
  let rawQuery: Fn;
  let clientFindMany: Fn;
  let clientsCreate: Fn;
  let eventCreate: Fn;
  let storage: { read: Fn; write: Fn; newKey: Fn; remove: Fn };
  let service: OnboardingSubmissionsService;
  let keys: number;

  beforeEach(() => {
    keys = 0;
    submissionFindFirst = vi.fn().mockResolvedValue(detail);
    submissionFindMany = vi.fn().mockResolvedValue([]);
    submissionCount = vi.fn().mockResolvedValue(0);
    submissionUpdate = vi.fn().mockResolvedValue({});
    docsFindMany = vi.fn().mockResolvedValue([]);
    rawQuery = vi.fn().mockResolvedValue([]);
    clientFindMany = vi.fn().mockResolvedValue([]);
    clientsCreate = vi.fn().mockResolvedValue({ id: id(40) });
    eventCreate = vi.fn().mockResolvedValue({});
    storage = {
      read: vi.fn().mockImplementation(async () => ({
        stream: Readable.from([Buffer.from('abc')]),
        size: 3,
      })),
      write: vi.fn().mockResolvedValue(undefined),
      newKey: vi.fn().mockImplementation((ext: string) => {
        keys += 1;
        return `new-${keys}${ext}`;
      }),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    const tx = {
      $queryRaw: rawQuery,
      client: { findMany: clientFindMany },
      clientOnboardingSubmission: {
        findFirst: submissionFindFirst,
        findUniqueOrThrow: vi.fn().mockResolvedValue(pending),
        update: submissionUpdate,
      },
      clientOnboardingEvent: { create: eventCreate },
      clientContact: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      clientOnboardingDocument: { findMany: docsFindMany },
      clientAgreement: {
        create: vi.fn().mockResolvedValue({ id: id(70) }),
      },
      clientAgreementVersion: { create: vi.fn().mockResolvedValue({}) },
      clientGstCertificate: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $queryRaw: rawQuery,
      client: { findMany: clientFindMany },
      clientOnboardingSubmission: {
        findFirst: submissionFindFirst,
        findMany: submissionFindMany,
        count: submissionCount,
      },
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: unknown) => unknown)(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    } as unknown as PrismaService;
    service = new OnboardingSubmissionsService(
      prisma,
      { create: clientsCreate } as unknown as ClientsService,
      storage as unknown as FileStorageService,
      {
        assertWithin: vi.fn().mockResolvedValue(undefined),
      } as unknown as LimitsService,
    );
  });

  it('treats a whitespace-only GSTIN as none: binds null and matches on the name alone', async () => {
    submissionFindFirst.mockResolvedValueOnce({ ...detail, gstin: '   ' });
    rawQuery.mockResolvedValueOnce([{ id: id(50) }]);
    clientFindMany.mockResolvedValueOnce([
      {
        id: id(50),
        code: 1,
        name: 'Other Co',
        // a client whose GSTIN is also blank must not be a GSTIN match
        gstin: '   ',
        archivedAt: null,
      },
      {
        id: id(51),
        code: 2,
        name: 'Deepa Textiles',
        gstin: null,
        archivedAt: null,
      },
    ]);
    const res = await service.findOne(OWNER, id(10));
    expect(rawQuery.mock.calls[0]!.slice(-2)).toEqual([null, null]);
    expect(res.matches.map((m) => [m.code, m.matchedOn])).toEqual([
      [2, ['NAME']],
    ]);
  });

  it('returns the decision time and decider of an approved submission and runs no match lookup', async () => {
    const decidedAt = new Date('2026-11-06T09:30:00Z');
    submissionFindFirst.mockResolvedValueOnce({
      ...detail,
      status: 'APPROVED',
      decidedAt,
      decidedBy: { id: id(1), name: 'Deepa' },
      clientId: id(40),
    });
    const res = await service.findOne(OWNER, id(10));
    expect(res.decidedAt).toBe('2026-11-06T09:30:00.000Z');
    expect(res.decidedBy).toEqual({ id: id(1), name: 'Deepa' });
    expect(res.clientId).toBe(id(40));
    expect(res.matches).toEqual([]);
    expect(res.matchesTruncated).toBe(false);
    expect(rawQuery).not.toHaveBeenCalled();
  });

  it('reads the code 0 from ONB-0 and 0 as the code term, not as absent', async () => {
    for (const q of ['ONB-0', '0', 'ONB 000']) {
      submissionFindMany.mockClear();
      await service.list(OWNER, { page: 1, pageSize: 20, q } as never);
      const or = submissionFindMany.mock.calls[0]![0].where.AND[2].OR;
      expect(or).toContainEqual({ code: 0 });
      expect(or).toHaveLength(3);
    }
  });

  it('limits a status filter to that status and keeps the scope term first', async () => {
    await service.list(OWNER, {
      page: 1,
      pageSize: 20,
      status: 'REJECTED',
    } as never);
    const where = submissionFindMany.mock.calls[0]![0].where;
    expect(where.AND[0]).toEqual({ invite: expect.anything() });
    expect(where.AND[1]).toEqual({ status: 'REJECTED' });
    expect(submissionCount).toHaveBeenCalledWith({ where });
  });

  it.each(['TL', 'RECRUITER', 'ACCOUNTS'] as const)(
    'gives a %s an empty scope on list and no match on approve, with no client created',
    async (role) => {
      const caller = { ...OWNER, role, reportsToId: id(2) };
      await service.list(caller, { page: 1, pageSize: 20 } as never);
      expect(submissionFindMany.mock.calls[0]![0].where.AND[0]).toEqual({
        id: { in: [] },
      });
      submissionFindFirst.mockResolvedValueOnce(null);
      await expect(
        service.approve(caller, id(10), { copyAgreement: true }, NOW),
      ).rejects.toMatchObject({ message: 'This submission was not found.' });
      expect(submissionFindFirst.mock.calls.at(-1)![0].where).toEqual({
        AND: [{ id: id(10) }, { id: { in: [] } }],
      });
      expect(clientsCreate).not.toHaveBeenCalled();
      expect(submissionUpdate).not.toHaveBeenCalled();
      expect(eventCreate).not.toHaveBeenCalled();
      expect(storage.remove).not.toHaveBeenCalled();
    },
  );

  it('rethrows a failed client create unchanged, writes no decision and removes nothing', async () => {
    const boom = new Error('client');
    clientsCreate.mockRejectedValueOnce(boom);
    await expect(
      service.approve(OWNER, id(10), { copyAgreement: true }, NOW),
    ).rejects.toBe(boom);
    expect(storage.write).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
    expect(submissionUpdate).not.toHaveBeenCalled();
    expect(eventCreate).not.toHaveBeenCalled();
  });

  it('removes the agreement copy too when a later GST certificate copy fails', async () => {
    docsFindMany.mockImplementation(
      async (args: { where: { kind?: string } }) =>
        args.where.kind === 'AGREEMENT'
          ? [
              {
                key: 'agreement-1.pdf',
                fileName: 'agreement-1.pdf',
                sizeBytes: 3,
              },
            ]
          : [
              {
                key: 'a.png',
                fileName: 'a',
                mimeType: 'image/png',
                sizeBytes: 3,
              },
            ],
    );
    storage.read
      .mockResolvedValueOnce({
        stream: Readable.from([Buffer.from('abc')]),
        size: 3,
      })
      .mockResolvedValueOnce(null);
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    await expect(
      service.approve(OWNER, id(10), { copyAgreement: true }, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).toHaveBeenCalledWith('new-1.pdf');
    expect(submissionUpdate).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('writes the approval as APPROVED with the approver, the time and the new client', async () => {
    const res = await service.approve(OWNER, id(10), { managerId: id(2) }, NOW);
    expect(clientsCreate.mock.calls[0]![1]).toMatchObject({
      name: 'Deepa Textiles',
      managerId: id(2),
    });
    expect(submissionUpdate).toHaveBeenCalledWith({
      where: { id: id(10) },
      data: {
        status: 'APPROVED',
        decidedById: OWNER.id,
        decidedAt: NOW,
        clientId: id(40),
      },
    });
    expect(eventCreate).toHaveBeenCalledWith({
      data: {
        inviteId: id(30),
        submissionId: id(10),
        kind: 'APPROVED',
        changedById: OWNER.id,
      },
    });
    expect(res.id).toBe(id(10));
  });

  it('caps the read-back at ten matches and flags the cut when the client read is full', async () => {
    rawQuery.mockResolvedValueOnce(
      Array.from({ length: 500 }, (_, i) => ({ id: id(1000 + i) })),
    );
    clientFindMany.mockResolvedValueOnce(
      Array.from({ length: 11 }, (_, i) => ({
        id: id(1000 + i),
        code: i + 1,
        name: 'Deepa Textiles',
        gstin: null,
        archivedAt: null,
      })),
    );
    const res = await service.findOne(OWNER, id(10));
    const args = clientFindMany.mock.calls[0]![0];
    expect(args.take).toBe(11);
    expect(args.where.AND[0].id.in).toHaveLength(500);
    expect(res.matches).toHaveLength(10);
    expect(res.matchesTruncated).toBe(true);
  });
});
