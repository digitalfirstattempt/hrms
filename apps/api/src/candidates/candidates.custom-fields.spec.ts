import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CandidatesService } from './candidates.service.js';

const id = '00000000-0000-4000-8000-000000000020';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'RECRUITER' as const,
  reportsToId: null,
};
const phone = '9876543210';
const defs = [
  { id: 'f-text', label: 'Languages', type: 'TEXT', options: [] },
  { id: 'f-pick', label: 'Shift', type: 'SELECT', options: ['Day', 'Night'] },
];

// T-845 (F-112): custom field values on create and update. The rules per type are in candidate-fields.spec.ts.
describe('CandidatesService custom fields', () => {
  const row = {
    id,
    customFields: {},
    createdAt: new Date('2026-11-05T00:00:00Z'),
    archivedAt: null,
  };
  const tx = {
    $queryRaw: vi.fn(),
    candidate: { update: vi.fn() },
    candidateCustomValueChange: { create: vi.fn() },
  };
  const prisma = {
    candidate: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    customField: { findMany: vi.fn() },
    candidateCustomValueChange: { create: vi.fn() },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const service = new CandidatesService(
    prisma as unknown as PrismaService,
    {} as FileStorageService,
    { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.candidate.findFirst.mockResolvedValue({ resumeKey: null });
    prisma.candidate.findMany.mockResolvedValue([]);
    prisma.candidate.create.mockResolvedValue(row);
    prisma.candidate.updateMany.mockResolvedValue({ count: 1 });
    prisma.candidate.findUniqueOrThrow.mockResolvedValue(row);
    prisma.customField.findMany.mockResolvedValue(defs);
    tx.$queryRaw.mockResolvedValue([{ customFields: { 'f-pick': 'Day' } }]);
    tx.candidate.update.mockResolvedValue({});
    tx.candidateCustomValueChange.create.mockResolvedValue({});
    prisma.candidateCustomValueChange.create.mockResolvedValue({});
  });

  it('writes the checked values on create and answers with them', async () => {
    prisma.candidate.create.mockResolvedValue({
      ...row,
      customFields: { 'f-text': 'Hindi' },
    });
    const created = await service.create(caller, {
      name: 'Deepa',
      phone,
      customFields: { 'f-text': ' Hindi ', 'f-pick': null },
    });
    expect(prisma.candidate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          name: 'Deepa',
          phone,
          customFields: { 'f-text': 'Hindi' },
          ownerId: caller.id,
          agencyId: caller.agencyId,
        },
      }),
    );
    expect(created.customFields).toEqual({ 'f-text': 'Hindi' });
  });

  it('reads no field definitions when no values are sent', async () => {
    await service.create(caller, { name: 'Deepa', phone });
    await service.create(caller, { name: 'Deepa', phone, customFields: {} });
    expect(prisma.customField.findMany).not.toHaveBeenCalled();
  });

  it('refuses a bad value before writing', async () => {
    await expect(
      service.create(caller, {
        name: 'Deepa',
        phone,
        customFields: { 'f-pick': 'Evening' },
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.candidate.create).not.toHaveBeenCalled();
  });

  it('merges an edit into the stored values under a row lock', async () => {
    await service.update(caller, id, {
      currentCompany: 'Acme',
      customFields: { 'f-text': 'Marathi' },
    });
    expect(tx.candidate.update).toHaveBeenCalledWith({
      where: { id },
      data: {
        currentCompany: 'Acme',
        customFields: { 'f-pick': 'Day', 'f-text': 'Marathi' },
      },
    });
    expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
  });

  // T-2420 (D-22407): the value trail holds field ids only, never a value.
  describe('value audit trail', () => {
    it('logs the filled-in field ids on create, with who and the agency, and no value', async () => {
      await service.create(caller, {
        name: 'Deepa',
        phone,
        customFields: { 'f-text': 'Secret Hindi', 'f-pick': 'Day' },
      });
      expect(prisma.candidateCustomValueChange.create).toHaveBeenCalledTimes(1);
      const call = prisma.candidateCustomValueChange.create.mock.calls[0][0];
      expect(call).toEqual({
        data: {
          agencyId: caller.agencyId,
          candidateId: id,
          fieldIds: ['f-pick', 'f-text'],
          changedById: caller.id,
        },
      });
      expect(JSON.stringify(call)).not.toContain('Secret Hindi');
    });

    it('writes no row when create sends no custom values or only clears', async () => {
      await service.create(caller, { name: 'Deepa', phone });
      await service.create(caller, { name: 'Deepa', phone, customFields: {} });
      await service.create(caller, {
        name: 'Deepa',
        phone,
        customFields: { 'f-text': null },
      });
      expect(prisma.candidateCustomValueChange.create).not.toHaveBeenCalled();
    });

    it('logs only the ids whose value changed on update, in the same transaction', async () => {
      await service.update(caller, id, {
        customFields: { 'f-text': 'Marathi', 'f-pick': 'Day' },
      });
      expect(tx.candidateCustomValueChange.create).toHaveBeenCalledWith({
        data: {
          agencyId: caller.agencyId,
          candidateId: id,
          fieldIds: ['f-text'],
          changedById: caller.id,
        },
      });
      expect(prisma.candidateCustomValueChange.create).not.toHaveBeenCalled();
      expect(
        JSON.stringify(tx.candidateCustomValueChange.create.mock.calls),
      ).not.toContain('Marathi');
    });

    it('logs a cleared field and writes nothing when the edit changes no value', async () => {
      await service.update(caller, id, { customFields: { 'f-pick': null } });
      expect(
        tx.candidateCustomValueChange.create.mock.calls[0][0].data.fieldIds,
      ).toEqual(['f-pick']);
      tx.candidateCustomValueChange.create.mockClear();
      await service.update(caller, id, { customFields: { 'f-pick': 'Day' } });
      expect(tx.candidateCustomValueChange.create).not.toHaveBeenCalled();
    });

    it('writes no row for an edit without custom values, or one that finds the candidate archived', async () => {
      await service.update(caller, id, { currentCompany: 'Acme' });
      expect(tx.candidateCustomValueChange.create).not.toHaveBeenCalled();
      tx.$queryRaw.mockResolvedValue([]);
      await expect(
        service.update(caller, id, { customFields: { 'f-text': 'x' } }),
      ).rejects.toThrow(NotFoundException);
      expect(tx.candidateCustomValueChange.create).not.toHaveBeenCalled();
    });
  });

  it('is a 404 when the candidate was archived while the edit waited for the lock', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    await expect(
      service.update(caller, id, { customFields: { 'f-text': 'x' } }),
    ).rejects.toThrow(NotFoundException);
    expect(tx.candidate.update).not.toHaveBeenCalled();
  });

  it('takes the plain path when the edit carries no custom values', async () => {
    await service.update(caller, id, { currentCompany: 'Acme' });
    expect(prisma.candidate.updateMany).toHaveBeenCalledWith({
      where: { id, archivedAt: null },
      data: { currentCompany: 'Acme' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
