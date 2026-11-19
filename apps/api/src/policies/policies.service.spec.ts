import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PoliciesService } from './policies.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('PoliciesService rules', () => {
  const OWNER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(1),
    name: 'Deepa',
    role: 'BOSS' as const,
  };
  const RECRUITER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: id(2),
    name: 'Deepa',
    role: 'RECRUITER' as const,
  };
  const row = {
    id: id(10),
    title: 'Leave policy',
    body: 'Apply a week ahead.',
    version: 2,
    createdBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: id(1),
      name: 'Deepa',
      role: 'BOSS' as const,
    },
    createdAt: new Date('2026-10-09T12:00:00Z'),
    updatedAt: new Date('2026-10-12T12:00:00Z'),
    archivedAt: null,
    acknowledgements: [] as { version: number; createdAt: Date }[],
  };
  let findFirst: ReturnType<typeof vi.fn>;
  let updateMany: ReturnType<typeof vi.fn>;
  let ackCreateMany: ReturnType<typeof vi.fn>;
  let userCount: ReturnType<typeof vi.fn>;
  let service: PoliciesService;
  const txUpdate = vi.fn();
  const txCreate = vi.fn();
  const txUserFindMany = vi.fn();
  const txNotifyMany = vi.fn();
  const changeCreate = vi.fn();
  const queryRaw = vi.fn();

  beforeEach(() => {
    findFirst = vi.fn();
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    ackCreateMany = vi.fn().mockResolvedValue({ count: 1 });
    userCount = vi.fn().mockResolvedValue(3);
    txUpdate.mockReset().mockResolvedValue({ ...row, version: 3 });
    changeCreate.mockReset().mockResolvedValue({});
    txCreate.mockReset().mockResolvedValue({ ...row, version: 1 });
    txUserFindMany.mockReset().mockResolvedValue([{ id: id(2) }]);
    txNotifyMany.mockReset().mockResolvedValue({ count: 1 });
    queryRaw.mockReset();
    const tx = {
      $queryRaw: queryRaw,
      policy: { update: txUpdate, create: txCreate },
      user: { findMany: txUserFindMany },
      notification: { createMany: txNotifyMany },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      policyChange: { create: changeCreate },
    };
    const prisma = {
      policy: { findFirst, updateMany },
      policyAcknowledgement: { createMany: ackCreateMany },
      user: { count: userCount },
      $transaction: (run: (t: typeof tx) => unknown) => run(tx),
    } as unknown as PrismaService;
    service = new PoliciesService(prisma);
  });

  describe('publish (T-804)', () => {
    it('asks the people who report up to the author to read it, in the same transaction', async () => {
      await service.publish(OWNER, { title: row.title, body: row.body });
      expect(txUserFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              {
                OR: [
                  { reportsToId: OWNER.id },
                  { reportsTo: { reportsToId: OWNER.id } },
                  { reportsTo: { reportsTo: { reportsToId: OWNER.id } } },
                ],
              },
              {
                agencyId: OWNER.agencyId,
                archivedAt: null,
                id: { not: OWNER.id },
              },
            ],
          },
        }),
      );
      expect(txNotifyMany).toHaveBeenCalledWith({
        data: [
          {
            userId: id(2),
            kind: 'POLICY_PUBLISHED',
            message: `Deepa published a policy: ${row.title}. Please read it and confirm.`,
          },
        ],
        skipDuplicates: undefined,
      });
    });
  });

  describe('revise', () => {
    const dto = {
      title: 'Leave policy',
      body: 'Apply two weeks ahead.',
      version: 2,
    };

    it('adds 1 to the version and logs it with the person from the session', async () => {
      queryRaw.mockResolvedValue([
        { title: row.title, body: row.body, version: 2 },
      ]);
      const res = await service.revise(OWNER, row.id, dto);
      expect(txUpdate.mock.calls[0]?.[0]).toMatchObject({
        data: { body: dto.body, version: 3 },
      });
      expect(changeCreate.mock.calls[0]?.[0]).toMatchObject({
        data: { fromVersion: 2, toVersion: 3, changedById: OWNER.id },
      });
      expect(res.version).toBe(3);
      expect(txNotifyMany).toHaveBeenCalledWith({
        data: [
          {
            userId: id(2),
            kind: 'POLICY_PUBLISHED',
            message: `Deepa published version 3 of ${dto.title}. Please read it and confirm again.`,
          },
        ],
        skipDuplicates: undefined,
      });
    });

    it('is a 409 when a newer version was published since', async () => {
      queryRaw.mockResolvedValue([
        { title: row.title, body: row.body, version: 3 },
      ]);
      await expect(service.revise(OWNER, row.id, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(txUpdate).not.toHaveBeenCalled();
    });

    it('is a 400 when nothing changed, so nobody is asked again for the same text', async () => {
      queryRaw.mockResolvedValue([
        { title: row.title, body: row.body, version: 2 },
      ]);
      await expect(
        service.revise(OWNER, row.id, { ...dto, body: row.body }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(changeCreate).not.toHaveBeenCalled();
    });

    it('is a 404 when archived or missing', async () => {
      queryRaw.mockResolvedValue([]);
      await expect(service.revise(OWNER, row.id, dto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('acknowledge', () => {
    it('records the tick for the session user and the version read', async () => {
      findFirst
        .mockResolvedValueOnce({ version: 2 })
        .mockResolvedValueOnce(row);
      await service.acknowledge(RECRUITER, row.id, { version: 2 });
      expect(ackCreateMany).toHaveBeenCalledWith({
        data: [{ policyId: row.id, userId: RECRUITER.id, version: 2 }],
        skipDuplicates: true,
      });
    });

    it('is a 409 for a version that is no longer current', async () => {
      findFirst.mockResolvedValue({ version: 3 });
      await expect(
        service.acknowledge(RECRUITER, row.id, { version: 2 }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(ackCreateMany).not.toHaveBeenCalled();
    });

    it('is a 404 for an archived or missing policy', async () => {
      findFirst.mockResolvedValue(null);
      await expect(
        service.acknowledge(RECRUITER, row.id, { version: 2 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('a tick on an older version does not count as acknowledged', async () => {
      findFirst.mockResolvedValueOnce({ version: 2 }).mockResolvedValueOnce({
        ...row,
        acknowledgements: [{ version: 1, createdAt: new Date() }],
      });
      const res = await service.acknowledge(RECRUITER, row.id, { version: 2 });
      expect(res.acknowledgedAt).toBeNull();
    });
  });

  it('shows the pending count to the Owner only, not to a Recruiter', async () => {
    findFirst
      .mockResolvedValueOnce({ version: 2 })
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce({ version: 2 })
      .mockResolvedValueOnce(row);
    expect(
      (await service.acknowledge(OWNER, row.id, { version: 2 })).pendingCount,
    ).toBe(3);
    expect(
      (await service.acknowledge(RECRUITER, row.id, { version: 2 }))
        .pendingCount,
    ).toBeNull();
    expect(userCount).toHaveBeenCalledTimes(1);
  });

  it('a second archive is a 404 and keeps the first time', async () => {
    updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(OWNER, row.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
