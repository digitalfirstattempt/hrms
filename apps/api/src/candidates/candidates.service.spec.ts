import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CandidatesService } from './candidates.service.js';

const id = '00000000-0000-4000-8000-000000000020';
const caller = {
  id: '00000000-0000-4000-8000-000000000001',
  role: 'RECRUITER' as const,
  reportsToId: null,
};
const pdf = {
  originalname: 'Deepa.pdf',
  buffer: Buffer.from('%PDF-1.7'),
  size: 8,
};

describe('CandidatesService.uploadResume', () => {
  let prisma: {
    candidate: { findFirst: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let tx: {
    $queryRaw: ReturnType<typeof vi.fn>;
    candidate: { update: ReturnType<typeof vi.fn> };
  };
  let storage: {
    newKey: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  let service: CandidatesService;

  beforeEach(() => {
    tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ resumeKey: 'old.pdf' }]),
      candidate: { update: vi.fn().mockResolvedValue({}) },
    };
    prisma = {
      candidate: { findFirst: vi.fn().mockResolvedValue({ resumeKey: null }) },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    storage = {
      newKey: vi.fn().mockReturnValue('new.pdf'),
      write: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
    );
  });

  it('checks the scope before looking at the file, so outside it is always 404', async () => {
    prisma.candidate.findFirst.mockResolvedValue(null);
    await expect(service.uploadResume(caller, id, undefined)).rejects.toThrow(
      NotFoundException,
    );
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses a wrong type without writing anything', async () => {
    await expect(
      service.uploadResume(caller, id, { ...pdf, originalname: 'Deepa.txt' }),
    ).rejects.toThrow(BadRequestException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('writes the new file, switches the row, then deletes the old file', async () => {
    const res = await service.uploadResume(caller, id, pdf);
    expect(storage.write).toHaveBeenCalledWith('new.pdf', pdf.buffer);
    expect(tx.candidate.update).toHaveBeenCalledWith({
      where: { id },
      data: expect.objectContaining({
        resumeKey: 'new.pdf',
        resumeMimeType: 'application/pdf',
        resumeSizeBytes: 8,
      }),
    });
    expect(storage.remove).toHaveBeenCalledWith('old.pdf');
    expect(res).toMatchObject({ fileName: 'Deepa.pdf', sizeBytes: 8 });
  });

  it('deletes the new file and keeps the old one when the row switch fails', async () => {
    tx.$queryRaw.mockResolvedValue([]); // archived meanwhile
    await expect(service.uploadResume(caller, id, pdf)).rejects.toThrow(
      NotFoundException,
    );
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).toHaveBeenCalledWith('new.pdf');
  });

  it('still succeeds when the replaced file cannot be deleted', async () => {
    storage.remove.mockRejectedValue(new Error('EACCES'));
    await expect(service.uploadResume(caller, id, pdf)).resolves.toMatchObject({
      fileName: 'Deepa.pdf',
    });
  });
});
