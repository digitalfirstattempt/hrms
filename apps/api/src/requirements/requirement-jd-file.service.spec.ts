import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { RESUME_MAX_BYTES } from '../candidates/resume-file.js';
import { requirementScope } from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { JD_FILE_TOO_LARGE } from './jd-file-upload.interceptor.js';
import { RequirementJdFileService } from './requirement-jd-file.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const caller = (role: Role = 'MANAGER') => ({
  id: id(1),
  role,
  reportsToId: null,
  agencyId: id(900),
});

const PDF = Buffer.from('%PDF-1.7 Deepa job description');
const pdf = (size = PDF.length, originalname = 'Deepa JD.pdf') => ({
  originalname,
  size,
  buffer: PDF,
});

const locked = (over: Record<string, unknown> = {}) => ({
  jdFileKey: null,
  jdFileName: null,
  jdFileSizeBytes: null,
  status: 'OPEN',
  openings: 3,
  priority: 'MEDIUM',
  feePaise: 5_000_00,
  replacementDays: 30,
  ...over,
});

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([locked()]),
    requirement: { update: vi.fn().mockResolvedValue({}) },
    requirementChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    requirement: {
      findFirst: vi.fn().mockResolvedValue({
        jdFileKey: null,
        jdFileName: null,
        jdFileMimeType: null,
      }),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue('new-key.pdf'),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const service = new RequirementJdFileService(
    prisma as unknown as PrismaService,
    storage as unknown as FileStorageService,
    limits as unknown as LimitsService,
  );
  return { service, prisma, tx, storage, limits };
}

describe('RequirementJdFileService (T-2151)', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    error.mockRestore();
  });

  describe('upload', () => {
    it('no file is a 400 and nothing is written', async () => {
      const { service, storage, prisma } = setup();
      const err: unknown = await service
        .upload(caller(), id(20), undefined)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).message).toBe(
        'Choose the JD file to upload.',
      );
      expect(storage.write).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a zero-byte file is a 400', async () => {
      const { service, storage } = setup();
      await expect(service.upload(caller(), id(20), pdf(0))).rejects.toThrow(
        'The JD file is empty.',
      );
      expect(storage.newKey).not.toHaveBeenCalled();
      expect(storage.write).not.toHaveBeenCalled();
    });

    it('one byte over the limit is a 400 with the too-large sentence, the limit itself is accepted', async () => {
      const over = setup();
      await expect(
        over.service.upload(caller(), id(20), pdf(RESUME_MAX_BYTES + 1)),
      ).rejects.toThrow(JD_FILE_TOO_LARGE);
      expect(over.storage.write).not.toHaveBeenCalled();

      const at = setup();
      await expect(
        at.service.upload(caller(), id(20), pdf(RESUME_MAX_BYTES)),
      ).resolves.toMatchObject({ sizeBytes: RESUME_MAX_BYTES });
      expect(at.storage.write).toHaveBeenCalledOnce();
    });

    it('a file that is not a PDF, DOC or DOCX (wrong extension or wrong signature) is a 400', async () => {
      const { service, storage } = setup();
      await expect(
        service.upload(caller(), id(20), pdf(PDF.length, 'logo.png')),
      ).rejects.toThrow('The JD file must be a PDF, DOC or DOCX file.');
      // A .pdf name over bytes that are not a PDF.
      await expect(
        service.upload(caller(), id(20), {
          originalname: 'jd.pdf',
          size: 4,
          buffer: Buffer.from('nope'),
        }),
      ).rejects.toThrow(BadRequestException);
      expect(storage.write).not.toHaveBeenCalled();
    });

    it('a requirement out of scope or archived is a 404 before any file is written', async () => {
      const { service, prisma, storage } = setup();
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      const asked = caller('RECRUITER');
      await expect(service.upload(asked, id(20), pdf())).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.requirement.findFirst).toHaveBeenCalledExactlyOnceWith({
        where: {
          AND: [{ id: id(20) }, requirementScope(asked), { archivedAt: null }],
        },
        select: { jdFileKey: true, jdFileName: true, jdFileMimeType: true },
      });
      expect(storage.write).not.toHaveBeenCalled();
    });

    it('a first upload writes the file, the row and a change row, and returns the metadata', async () => {
      const { service, tx, storage, limits } = setup();
      const res = await service.upload(
        caller(),
        id(20),
        pdf(PDF.length, 'Deepa JD.pdf'),
      );
      expect(storage.newKey).toHaveBeenCalledWith('.pdf');
      expect(storage.write).toHaveBeenCalledWith('new-key.pdf', PDF);
      expect(limits.assertWithin).toHaveBeenCalledExactlyOnceWith(
        tx,
        id(900),
        'STORAGE_BYTES',
        PDF.length,
      );
      expect(tx.requirement.update).toHaveBeenCalledExactlyOnceWith({
        where: { id: id(20) },
        data: {
          jdFileKey: 'new-key.pdf',
          jdFileName: 'Deepa JD.pdf',
          jdFileMimeType: 'application/pdf',
          jdFileSizeBytes: PDF.length,
          jdFileUploadedAt: expect.any(Date) as unknown,
        },
      });
      expect(tx.requirementChange.create).toHaveBeenCalledExactlyOnceWith({
        data: {
          requirementId: id(20),
          fromStatus: 'OPEN',
          toStatus: 'OPEN',
          fromOpenings: 3,
          toOpenings: 3,
          fromPriority: 'MEDIUM',
          toPriority: 'MEDIUM',
          fromFeePaise: 5_000_00,
          toFeePaise: 5_000_00,
          fromReplacementDays: 30,
          toReplacementDays: 30,
          fromJdFileName: null,
          toJdFileName: 'Deepa JD.pdf',
          changedById: id(1),
        },
      });
      expect(res).toEqual({
        fileName: 'Deepa JD.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
        uploadedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/) as unknown,
      });
      // No old file: nothing is deleted.
      expect(storage.remove).not.toHaveBeenCalled();
    });

    it('the row is locked FOR UPDATE on the live requirement', async () => {
      const { service, tx } = setup();
      await service.upload(caller(), id(20), pdf());
      expect(tx.$queryRaw).toHaveBeenCalledOnce();
      const sql = (tx.$queryRaw.mock.calls[0]![0] as string[]).join('?');
      expect(sql).toContain('"archivedAt" IS NULL');
      expect(sql).toContain('FOR UPDATE');
    });

    it('a replacement is charged only for the growth, logs the old name and deletes the old file after the commit', async () => {
      const { service, tx, storage, limits } = setup();
      tx.$queryRaw.mockResolvedValueOnce([
        locked({
          jdFileKey: 'old-key.pdf',
          jdFileName: 'old.pdf',
          jdFileSizeBytes: 5,
        }),
      ]);
      await service.upload(caller(), id(20), pdf(PDF.length));
      expect(limits.assertWithin).toHaveBeenCalledWith(
        tx,
        id(900),
        'STORAGE_BYTES',
        PDF.length - 5,
      );
      expect(tx.requirementChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromJdFileName: 'old.pdf',
          toJdFileName: 'Deepa JD.pdf',
        }) as unknown,
      });
      expect(storage.remove).toHaveBeenCalledExactlyOnceWith('old-key.pdf');
      // The old file goes only after the swap committed.
      expect(storage.remove.mock.invocationCallOrder[0]).toBeGreaterThan(
        tx.requirement.update.mock.invocationCallOrder[0]!,
      );
    });

    it('a smaller replacement passes a negative delta (a release, not an error) and still removes the old file', async () => {
      const { service, tx, storage, limits } = setup();
      tx.$queryRaw.mockResolvedValueOnce([
        locked({ jdFileKey: 'old-key.pdf', jdFileSizeBytes: 500 }),
      ]);
      await expect(
        service.upload(caller(), id(20), pdf(PDF.length)),
      ).resolves.toBeDefined();
      expect(limits.assertWithin).toHaveBeenCalledWith(
        tx,
        id(900),
        'STORAGE_BYTES',
        PDF.length - 500,
      );
      expect(storage.remove).toHaveBeenCalledWith('old-key.pdf');
    });

    it('a plan-limit refusal deletes the new file, rethrows the same error and writes nothing', async () => {
      const { service, tx, storage, limits } = setup();
      const refusal = new Error('Storage limit reached');
      limits.assertWithin.mockRejectedValueOnce(refusal);
      tx.$queryRaw.mockResolvedValueOnce([
        locked({ jdFileKey: 'old-key.pdf', jdFileSizeBytes: 1 }),
      ]);
      const err: unknown = await service
        .upload(caller(), id(20), pdf())
        .catch((e: unknown) => e);
      expect(err).toBe(refusal);
      expect(storage.remove).toHaveBeenCalledExactlyOnceWith('new-key.pdf');
      expect(tx.requirement.update).not.toHaveBeenCalled();
      expect(tx.requirementChange.create).not.toHaveBeenCalled();
    });

    it('a requirement archived between the scope check and the lock is a 404 and the new file is deleted', async () => {
      const { service, tx, storage, limits } = setup();
      tx.$queryRaw.mockResolvedValueOnce([]);
      const err: unknown = await service
        .upload(caller(), id(20), pdf())
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect((err as NotFoundException).message).toBe(
        'This requirement was not found.',
      );
      expect(storage.remove).toHaveBeenCalledExactlyOnceWith('new-key.pdf');
      expect(limits.assertWithin).not.toHaveBeenCalled();
    });

    it('a failed delete of the new file is logged and the original error still reaches the caller', async () => {
      const { service, tx, storage } = setup();
      tx.$queryRaw.mockResolvedValueOnce([]);
      storage.remove.mockRejectedValueOnce(new Error('disk'));
      await expect(service.upload(caller(), id(20), pdf())).rejects.toThrow(
        NotFoundException,
      );
      expect(warn).toHaveBeenCalledWith(
        'Could not delete JD file new-key.pdf: disk',
      );
    });

    it('a failed delete of the replaced file is logged and the upload still succeeds', async () => {
      const { service, tx, storage } = setup();
      tx.$queryRaw.mockResolvedValueOnce([
        locked({ jdFileKey: 'old-key.pdf', jdFileSizeBytes: 1 }),
      ]);
      storage.remove.mockRejectedValueOnce(new Error('disk'));
      await expect(
        service.upload(caller(), id(20), pdf()),
      ).resolves.toMatchObject({ fileName: 'Deepa JD.pdf' });
      expect(warn).toHaveBeenCalledWith(
        'Could not delete JD file old-key.pdf: disk',
      );
    });
  });

  describe('upload, storage and size edges', () => {
    it('a storage write that fails propagates the error and writes no row, no change row and no transaction', async () => {
      const { service, prisma, tx, storage, limits } = setup();
      storage.write.mockRejectedValueOnce(new Error('disk full'));
      await expect(service.upload(caller(), id(20), pdf())).rejects.toThrow(
        'disk full',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(limits.assertWithin).not.toHaveBeenCalled();
      expect(tx.requirement.update).not.toHaveBeenCalled();
      expect(tx.requirementChange.create).not.toHaveBeenCalled();
    });

    it('a replacement of the same size charges zero growth and removes the old file after the commit', async () => {
      const { service, tx, storage, limits } = setup();
      tx.$queryRaw.mockResolvedValueOnce([
        locked({
          jdFileKey: 'old-key.pdf',
          jdFileName: 'old.pdf',
          jdFileSizeBytes: PDF.length,
        }),
      ]);
      await service.upload(caller(), id(20), pdf());
      expect(limits.assertWithin).toHaveBeenCalledExactlyOnceWith(
        tx,
        id(900),
        'STORAGE_BYTES',
        0,
      );
      expect(storage.remove).toHaveBeenCalledExactlyOnceWith('old-key.pdf');
    });

    it('a file of exactly the size limit is accepted and the change row carries the new stored name', async () => {
      const { service, tx } = setup();
      const res = await service.upload(
        caller(),
        id(20),
        pdf(RESUME_MAX_BYTES, 'Deepa Big JD.pdf'),
      );
      expect(res.sizeBytes).toBe(RESUME_MAX_BYTES);
      expect(tx.requirement.update).toHaveBeenCalledWith({
        where: { id: id(20) },
        data: expect.objectContaining({
          jdFileSizeBytes: RESUME_MAX_BYTES,
          jdFileName: 'Deepa Big JD.pdf',
        }) as unknown,
      });
      expect(tx.requirementChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          toJdFileName: 'Deepa Big JD.pdf',
        }) as unknown,
      });
    });
  });

  describe('remove', () => {
    it('clears the five JD columns, logs a change with no new name and deletes the file after the commit', async () => {
      const { service, tx, storage } = setup();
      tx.$queryRaw.mockResolvedValueOnce([
        locked({
          jdFileKey: 'old-key.pdf',
          jdFileName: 'old.pdf',
          jdFileSizeBytes: 9,
        }),
      ]);
      await expect(service.remove(caller(), id(20))).resolves.toBeUndefined();
      expect(tx.requirement.update).toHaveBeenCalledExactlyOnceWith({
        where: { id: id(20) },
        data: {
          jdFileKey: null,
          jdFileName: null,
          jdFileMimeType: null,
          jdFileSizeBytes: null,
          jdFileUploadedAt: null,
        },
      });
      expect(tx.requirementChange.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          requirementId: id(20),
          fromJdFileName: 'old.pdf',
          toJdFileName: null,
          changedById: id(1),
        }) as unknown,
      });
      expect(storage.remove).toHaveBeenCalledExactlyOnceWith('old-key.pdf');
    });

    it('a requirement with no JD file is a 404 with the no-file sentence and nothing is written', async () => {
      const { service, tx, storage } = setup();
      const err: unknown = await service
        .remove(caller(), id(20))
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect((err as NotFoundException).message).toBe(
        'This requirement has no JD file.',
      );
      expect(tx.requirement.update).not.toHaveBeenCalled();
      expect(tx.requirementChange.create).not.toHaveBeenCalled();
      expect(storage.remove).not.toHaveBeenCalled();
    });

    it('a requirement out of scope is a 404 and no transaction starts', async () => {
      const { service, prisma } = setup();
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(service.remove(caller('TL'), id(20))).rejects.toThrow(
        'This requirement was not found.',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a requirement archived before the lock is a 404', async () => {
      const { service, tx, storage } = setup();
      tx.$queryRaw.mockResolvedValueOnce([]);
      await expect(service.remove(caller(), id(20))).rejects.toThrow(
        'This requirement was not found.',
      );
      expect(storage.remove).not.toHaveBeenCalled();
    });

    it('a failed delete of the file is logged, not thrown', async () => {
      const { service, tx, storage } = setup();
      tx.$queryRaw.mockResolvedValueOnce([
        locked({ jdFileKey: 'old-key.pdf' }),
      ]);
      storage.remove.mockRejectedValueOnce(new Error('disk'));
      await expect(service.remove(caller(), id(20))).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        'Could not delete JD file old-key.pdf: disk',
      );
    });
  });

  describe('download', () => {
    const stored = {
      jdFileKey: 'k.pdf',
      jdFileName: 'Deepa JD.pdf',
      jdFileMimeType: 'application/pdf',
    };

    it('streams the stored file with its name, type and the size on disk; the read is not limited to live requirements', async () => {
      const { service, prisma, storage } = setup();
      prisma.requirement.findFirst.mockResolvedValueOnce(stored);
      const stream = {} as unknown;
      storage.read.mockResolvedValueOnce({ stream, size: 1234 });
      const asked = caller('RECRUITER');
      const res = await service.download(asked, id(20));
      expect(res).toEqual({
        stream,
        fileName: 'Deepa JD.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1234,
      });
      expect(storage.read).toHaveBeenCalledWith('k.pdf');
      // An archived requirement keeps its link: the where has the scope but no archivedAt term.
      expect(prisma.requirement.findFirst).toHaveBeenCalledExactlyOnceWith({
        where: { AND: [{ id: id(20) }, requirementScope(asked), {}] },
        select: { jdFileKey: true, jdFileName: true, jdFileMimeType: true },
      });
    });

    it('a requirement out of scope is a 404 and the storage is not read', async () => {
      const { service, prisma, storage } = setup();
      prisma.requirement.findFirst.mockResolvedValueOnce(null);
      await expect(service.download(caller(), id(20))).rejects.toThrow(
        'This requirement was not found.',
      );
      expect(storage.read).not.toHaveBeenCalled();
    });

    it.each([
      ['key', { ...stored, jdFileKey: null }],
      ['name', { ...stored, jdFileName: null }],
      ['type', { ...stored, jdFileMimeType: null }],
    ])('no stored %s is a 404 with the no-file sentence', async (_n, row) => {
      const { service, prisma, storage } = setup();
      prisma.requirement.findFirst.mockResolvedValueOnce(row);
      await expect(service.download(caller(), id(20))).rejects.toThrow(
        'This requirement has no JD file.',
      );
      expect(storage.read).not.toHaveBeenCalled();
    });

    it('an unknown stored type is a plain Error (corrupt data), not a 404', async () => {
      const { service, prisma, storage } = setup();
      prisma.requirement.findFirst.mockResolvedValueOnce({
        ...stored,
        jdFileMimeType: 'image/png',
      });
      const err: unknown = await service
        .download(caller(), id(20))
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(NotFoundException);
      expect((err as Error).message).toBe(
        `Requirement ${id(20)} has an unknown JD file type.`,
      );
      expect(storage.read).not.toHaveBeenCalled();
    });

    it('a file missing on disk is logged and answered as 404', async () => {
      const { service, prisma, storage } = setup();
      prisma.requirement.findFirst.mockResolvedValueOnce(stored);
      storage.read.mockResolvedValueOnce(null);
      await expect(service.download(caller(), id(20))).rejects.toThrow(
        'This requirement has no JD file.',
      );
      expect(error).toHaveBeenCalledWith(
        `JD file missing for requirement ${id(20)}.`,
      );
    });
  });
});
