import { NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AnnouncementsService, archivableBy } from './announcements.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('archivableBy', () => {
  it('the Owner may archive any announcement', () => {
    expect(archivableBy({ id: id(1), role: 'BOSS' })).toEqual({});
  });

  it.each<Role>(['MANAGER', 'TL'])('a %s only their own', (role) => {
    expect(archivableBy({ id: id(1), role })).toEqual({ createdById: id(1) });
  });
});

describe('AnnouncementsService rules', () => {
  const TL = { id: id(2), role: 'TL' as const };
  const row = {
    id: id(10),
    title: 'Office closed on Friday',
    body: 'Enjoy the long weekend.',
    createdBy: { id: id(2), name: 'Deepa', role: 'TL' as const },
    createdAt: new Date('2026-10-09T12:00:00Z'),
    archivedAt: null,
  };
  let findFirst: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let service: AnnouncementsService;

  beforeEach(() => {
    findFirst = vi.fn();
    create = vi.fn().mockResolvedValue(row);
    update = vi.fn().mockResolvedValue(row);
    const prisma = {
      announcement: { findFirst, create, update },
    } as unknown as PrismaService;
    service = new AnnouncementsService(prisma);
  });

  it('sets the author from the session', async () => {
    const res = await service.create(TL, {
      title: row.title,
      body: row.body,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { title: row.title, body: row.body, createdById: TL.id },
      }),
    );
    expect(res.createdAt).toBe('2026-10-09T12:00:00.000Z');
  });

  it("someone else's announcement is a 404 to archive", async () => {
    findFirst.mockResolvedValueOnce(null);
    await expect(service.archive(TL, id(10))).rejects.toThrow(
      NotFoundException,
    );
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ id: id(10) }, { archivedAt: null }, { createdById: TL.id }],
        },
      }),
    );
    expect(update).not.toHaveBeenCalled();
  });
});
