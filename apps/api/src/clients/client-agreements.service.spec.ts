import type { ReadStream } from 'node:fs';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientAgreementsService } from './client-agreements.service.js';
import type { CreateClientAgreementDto } from './dto/create-client-agreement.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  id: id(1),
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: id(900),
};
const CLIENT = id(10);
const AGREEMENT = id(40);
const PAGE = { page: 1, pageSize: 10 } as never;

const pdf = (over: Partial<{ originalname: string; size: number }> = {}) => {
  const buffer = Buffer.from('%PDF-1.7\n%%EOF');
  return {
    originalname: 'MSA 2026.pdf',
    size: buffer.length,
    buffer,
    ...over,
  };
};

const version = {
  id: id(60),
  version: 2,
  fileName: 'MSA.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 14,
  uploadedAt: new Date('2026-11-01T00:00:00Z'),
  uploadedBy: { id: id(1), name: 'Deepa' },
};

const agreementRow = (over: Record<string, unknown> = {}) => ({
  id: AGREEMENT,
  clientId: CLIENT,
  kind: 'MSA',
  title: 'MSA',
  status: 'ACTIVE',
  effectiveOn: new Date('2026-01-01T00:00:00Z'),
  expiresOn: new Date('2026-11-20T00:00:00Z'),
  renewalStatus: null,
  committedHeadcount: 5,
  archivedAt: null as Date | null,
  _count: { versions: 2, deployments: 3 },
  versions: [version] as unknown[],
  ...over,
});

describe('ClientAgreementsService', () => {
  let agr: Record<string, ReturnType<typeof vi.fn>>;
  let ver: Record<string, ReturnType<typeof vi.fn>>;
  let client: { findFirst: ReturnType<typeof vi.fn> };
  let storage: Record<string, ReturnType<typeof vi.fn>>;
  let limits: { assertWithin: ReturnType<typeof vi.fn> };
  let service: ClientAgreementsService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-13T06:00:00Z'));
    agr = {
      findMany: vi.fn().mockResolvedValue([agreementRow()]),
      count: vi.fn().mockResolvedValue(1),
      findFirst: vi.fn().mockResolvedValue(agreementRow()),
      create: vi.fn().mockResolvedValue(agreementRow()),
      update: vi.fn().mockResolvedValue(agreementRow()),
    };
    ver = {
      findMany: vi.fn().mockResolvedValue([version]),
      count: vi.fn().mockResolvedValue(1),
      findUnique: vi.fn().mockResolvedValue(null),
      aggregate: vi.fn().mockResolvedValue({ _max: { version: 1 } }),
      create: vi.fn().mockResolvedValue(version),
    };
    client = { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) };
    storage = {
      newKey: vi.fn().mockReturnValue('k.pdf'),
      write: vi.fn().mockResolvedValue(undefined),
      read: vi.fn().mockResolvedValue(null),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
    const tx = {
      client,
      clientAgreement: agr,
      clientAgreementVersion: ver,
      $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new ClientAgreementsService(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
      { get: vi.fn().mockResolvedValue(30) } as unknown as AppSettingsService,
      limits as unknown as LimitsService,
    );
  });

  afterEach(() => vi.useRealTimers());

  describe('toResponse', () => {
    it('adds expiry, headcount shortfall and the current version', () => {
      const out = service.toResponse(agreementRow() as never, '2026-11-13', 30);
      expect(out).toMatchObject({
        effectiveOn: '2026-01-01',
        expiresOn: '2026-11-20',
        expiry: { state: 'EXPIRING', daysLeft: 7 },
        deployedHeadcount: 3,
        underCommitmentBy: 2,
        versionCount: 2,
        archivedAt: null,
      });
      expect(out.currentVersion?.uploadedAt).toBe('2026-11-01T00:00:00.000Z');
    });

    it('has no current version, expiry or shortfall for a bare agreement', () => {
      const out = service.toResponse(
        agreementRow({
          versions: [],
          expiresOn: null,
          committedHeadcount: null,
          archivedAt: new Date('2026-11-02T00:00:00Z'),
        }) as never,
        '2026-11-13',
        30,
      );
      expect(out.currentVersion).toBeNull();
      expect(out.expiry.state).toBe('NONE');
      expect(out.underCommitmentBy).toBeNull();
      expect(out.archivedAt).toBe('2026-11-02T00:00:00.000Z');
    });
  });

  describe('list', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.list(BOSS, CLIENT, PAGE)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('hides archived agreements by default', async () => {
      await service.list(BOSS, CLIENT, PAGE);
      const arg = agr.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(arg.where.AND).toContainEqual({ archivedAt: null });
    });

    it('applies every filter', async () => {
      await service.list(BOSS, CLIENT, {
        page: 1,
        pageSize: 10,
        archived: true,
        kind: 'MSA',
        status: 'ACTIVE',
        q: 'master',
      } as never);
      const arg = agr.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(arg.where.AND).not.toContainEqual({ archivedAt: null });
      expect(arg.where.AND).toContainEqual({ kind: 'MSA' });
      expect(arg.where.AND).toContainEqual({ status: 'ACTIVE' });
      expect(arg.where.AND).toContainEqual({
        title: { contains: 'master', mode: 'insensitive' },
      });
    });
  });

  describe('create', () => {
    const dto = (
      over: Partial<CreateClientAgreementDto> = {},
    ): CreateClientAgreementDto =>
      ({
        kind: 'MSA',
        title: 'MSA',
        status: 'ACTIVE',
        effectiveOn: '2026-01-01',
        ...over,
      }) as CreateClientAgreementDto;

    it('refuses an expiry before the effective date', async () => {
      await expect(
        service.create(BOSS, CLIENT, dto({ expiresOn: '2025-12-31' })),
      ).rejects.toThrow(/cannot be before/);
    });

    it('is a 404 outside scope, before or under the lock', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.create(BOSS, CLIENT, dto())).rejects.toBeInstanceOf(
        NotFoundException,
      );
      client.findFirst
        .mockReset()
        .mockResolvedValueOnce({ id: CLIENT })
        .mockResolvedValueOnce(null);
      await expect(service.create(BOSS, CLIENT, dto())).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('creates with null expiry and headcount by default', async () => {
      await service.create(BOSS, CLIENT, dto());
      const arg = agr.create.mock.calls[0]?.[0] as {
        data: { expiresOn: null; committedHeadcount: null };
      };
      expect(arg.data.expiresOn).toBeNull();
      expect(arg.data.committedHeadcount).toBeNull();
    });

    it('keeps the dates and the commitment it is given', async () => {
      await service.create(
        BOSS,
        CLIENT,
        dto({ expiresOn: '2027-01-01', committedHeadcount: 4 }),
      );
      const arg = agr.create.mock.calls[0]?.[0] as {
        data: { expiresOn: Date; committedHeadcount: number };
      };
      expect(arg.data.expiresOn).toEqual(new Date('2027-01-01T00:00:00Z'));
      expect(arg.data.committedHeadcount).toBe(4);
    });
  });

  describe('update', () => {
    it('is a 404 for an agreement not in scope or archived', async () => {
      agr.findFirst.mockResolvedValue(null);
      await expect(
        service.update(BOSS, CLIENT, AGREEMENT, { title: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses a new expiry before the stored effective date', async () => {
      await expect(
        service.update(BOSS, CLIENT, AGREEMENT, { expiresOn: '2025-01-01' }),
      ).rejects.toThrow(/cannot be before/);
    });

    it('refuses a new effective date after the stored expiry', async () => {
      await expect(
        service.update(BOSS, CLIENT, AGREEMENT, { effectiveOn: '2027-01-01' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('keeps the stored dates when the body names none, and clears an expiry on null', async () => {
      await service.update(BOSS, CLIENT, AGREEMENT, { title: 'New title' });
      const first = agr.update.mock.calls[0]?.[0] as {
        data: { expiresOn: Date; effectiveOn: Date };
      };
      expect(first.data.expiresOn).toEqual(new Date('2026-11-20T00:00:00Z'));
      await service.update(BOSS, CLIENT, AGREEMENT, { expiresOn: null });
      const second = agr.update.mock.calls[1]?.[0] as {
        data: { expiresOn: null };
      };
      expect(second.data.expiresOn).toBeNull();
    });
  });

  describe('archive', () => {
    it('stamps who archived it', async () => {
      await service.archive(BOSS, CLIENT, AGREEMENT);
      const arg = agr.update.mock.calls[0]?.[0] as {
        data: { archivedById: string };
      };
      expect(arg.data.archivedById).toBe(BOSS.id);
    });

    it('is a 404 for an agreement already archived', async () => {
      agr.findFirst.mockResolvedValue(null);
      await expect(
        service.archive(BOSS, CLIENT, AGREEMENT),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('versions', () => {
    it('is a 404 outside scope', async () => {
      agr.findFirst.mockResolvedValue(null);
      await expect(
        service.versions(BOSS, CLIENT, AGREEMENT, PAGE),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lists the files newest first', async () => {
      const page = await service.versions(BOSS, CLIENT, AGREEMENT, PAGE);
      expect(page.items[0]?.version).toBe(2);
      expect(page.total).toBe(1);
    });
  });

  describe('upload and addVersion', () => {
    it.each([
      ['no file', undefined, /Choose the agreement/],
      ['an empty file', pdf({ size: 0 }), /is empty/],
      ['a file over 2 MB', pdf({ size: 2 * 1024 * 1024 + 1 }), /./],
      ['a Word file', pdf({ originalname: 'a.docx' }), /must be a PDF/],
    ])('refuses %s', async (_label, file, message) => {
      await expect(
        service.upload(BOSS, CLIENT, AGREEMENT, file),
      ).rejects.toThrow(message);
      expect(storage.write).not.toHaveBeenCalled();
    });

    it('is a 404 for an agreement not in scope, before writing anything', async () => {
      agr.findFirst.mockResolvedValue(null);
      await expect(
        service.upload(BOSS, CLIENT, AGREEMENT, pdf()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(storage.write).not.toHaveBeenCalled();
    });

    it('adds the next version number and keeps the file', async () => {
      const out = await service.upload(BOSS, CLIENT, AGREEMENT, pdf());
      const arg = ver.create.mock.calls[0]?.[0] as {
        data: { version: number; fileKey: string };
      };
      expect(arg.data).toMatchObject({ version: 2, fileKey: 'k.pdf' });
      expect(out.version).toBe(2);
      expect(storage.remove).not.toHaveBeenCalled();
    });

    it('numbers the first version 1', async () => {
      ver.aggregate.mockResolvedValue({ _max: { version: null } });
      await service.upload(BOSS, CLIENT, AGREEMENT, pdf());
      const arg = ver.create.mock.calls[0]?.[0] as {
        data: { version: number };
      };
      expect(arg.data.version).toBe(1);
    });

    it('runs the in-transaction hook and returns its result', async () => {
      const hook = vi.fn().mockResolvedValue('done');
      const out = await service.addVersion(
        BOSS,
        CLIENT,
        AGREEMENT,
        pdf(),
        hook,
      );
      expect(out.result).toBe('done');
      expect(hook.mock.calls[0]?.[1]).toMatchObject({ version: 2 });
    });

    it('removes the file when the add fails, even if the removal fails too', async () => {
      limits.assertWithin.mockRejectedValue(new Error('limit'));
      storage.remove.mockRejectedValue(new Error('disk'));
      await expect(
        service.upload(BOSS, CLIENT, AGREEMENT, pdf()),
      ).rejects.toThrow('limit');
      expect(storage.remove).toHaveBeenCalledWith('k.pdf');
    });
  });

  describe('respondTo', () => {
    it('is a 404 outside scope', async () => {
      agr.findFirst.mockResolvedValue(null);
      await expect(
        service.respondTo(BOSS, CLIENT, AGREEMENT),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('answers the agreement read fresh', async () => {
      const out = await service.respondTo(BOSS, CLIENT, AGREEMENT);
      expect(out.id).toBe(AGREEMENT);
    });
  });

  describe('download', () => {
    it.each([0, -1, 2_147_483_648])(
      'is a 404 for version %s without touching the database',
      async (v) => {
        await expect(
          service.download(BOSS, CLIENT, AGREEMENT, v),
        ).rejects.toThrow(/version was not found/);
        expect(agr.findFirst).not.toHaveBeenCalled();
      },
    );

    it('is a 404 outside scope, for an unknown version, or a missing file', async () => {
      agr.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.download(BOSS, CLIENT, AGREEMENT, 1),
      ).rejects.toBeInstanceOf(NotFoundException);
      agr.findFirst.mockResolvedValueOnce({ id: AGREEMENT });
      await expect(
        service.download(BOSS, CLIENT, AGREEMENT, 1),
      ).rejects.toThrow(/version was not found/);
      agr.findFirst.mockResolvedValueOnce({ id: AGREEMENT });
      ver.findUnique.mockResolvedValue({
        fileKey: 'k',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
      });
      await expect(
        service.download(BOSS, CLIENT, AGREEMENT, 1),
      ).rejects.toThrow(/version was not found/);
    });

    it('streams the stored file', async () => {
      agr.findFirst.mockResolvedValueOnce({ id: AGREEMENT });
      ver.findUnique.mockResolvedValue({
        fileKey: 'k',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
      });
      const stream = {} as ReadStream;
      storage.read.mockResolvedValue({ stream, size: 9 });
      expect(await service.download(BOSS, CLIENT, AGREEMENT, 1)).toEqual({
        stream,
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 9,
      });
    });
  });
});
