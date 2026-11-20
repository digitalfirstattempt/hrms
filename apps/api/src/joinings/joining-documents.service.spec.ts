import { NotFoundException } from '@nestjs/common';
import { JOINING_DOCUMENT_TYPES } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { JoiningDocumentsService } from './joining-documents.service.js';
import type { JoiningsService } from './joinings.service.js';

const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'tl-1',
  role: 'TL',
  reportsToId: null,
} as const;
const tickedAt = new Date('2026-11-02T10:00:00Z');

function build(rows: object[] = [], visible = true) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const upsert = vi.fn().mockResolvedValue({
    documentType: 'PHOTO',
    status: 'WAIVED',
    tickedAt,
    tickedBy: { id: caller.id, name: 'Deepa' },
  });
  const assertVisible = vi.fn(async () => {
    if (!visible) throw new NotFoundException('This joining was not found.');
  });
  const service = new JoiningDocumentsService(
    { joiningDocument: { findMany, upsert } } as unknown as PrismaService,
    { assertVisible } as unknown as JoiningsService,
  );
  return { service, findMany, upsert, assertVisible };
}

describe('JoiningDocumentsService.list', () => {
  it('returns every document in list order, pending when there is no row', async () => {
    const { service } = build([
      {
        documentType: 'PAYSLIPS',
        status: 'RECEIVED',
        tickedAt,
        tickedBy: { id: 'u', name: 'Deepa' },
      },
    ]);
    const res = await service.list(caller, 'j-1');
    expect(res.items.map((i) => i.documentType)).toEqual([
      ...JOINING_DOCUMENT_TYPES,
    ]);
    expect(res.items.find((i) => i.documentType === 'PAYSLIPS')).toMatchObject({
      status: 'RECEIVED',
      tickedAt: tickedAt.toISOString(),
    });
    expect(res.items.find((i) => i.documentType === 'PHOTO')).toEqual({
      documentType: 'PHOTO',
      status: 'PENDING',
      tickedBy: null,
      tickedAt: null,
    });
    expect(res.pendingCount).toBe(JOINING_DOCUMENT_TYPES.length - 1);
  });

  it('a waived document is not pending', async () => {
    const { service } = build([
      {
        documentType: 'PHOTO',
        status: 'WAIVED',
        tickedAt,
        tickedBy: { id: 'u', name: 'Deepa' },
      },
    ]);
    expect((await service.list(caller, 'j-1')).pendingCount).toBe(
      JOINING_DOCUMENT_TYPES.length - 1,
    );
  });

  it('checks the joining is visible before it reads anything', async () => {
    const { service, findMany } = build([], false);
    await expect(service.list(caller, 'j-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('JoiningDocumentsService.set', () => {
  it('upserts one row with the caller as the person who ticked it', async () => {
    const { service, upsert } = build();
    const res = await service.set(caller, 'j-1', 'PHOTO', {
      status: 'WAIVED',
    });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          joiningId_documentType: { joiningId: 'j-1', documentType: 'PHOTO' },
        },
        create: expect.objectContaining({
          joiningId: 'j-1',
          documentType: 'PHOTO',
          status: 'WAIVED',
          tickedById: caller.id,
        }),
        update: expect.objectContaining({
          status: 'WAIVED',
          tickedById: caller.id,
        }),
      }),
    );
    expect(res).toMatchObject({
      documentType: 'PHOTO',
      status: 'WAIVED',
      tickedBy: { id: caller.id },
    });
  });

  it('writes nothing for a joining the caller cannot see', async () => {
    const { service, upsert } = build([], false);
    await expect(
      service.set(caller, 'j-1', 'PHOTO', { status: 'RECEIVED' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(upsert).not.toHaveBeenCalled();
  });
});
