import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  agreementRenewalDueMessage,
  agreementRenewalNoticeKey,
  RateEscalationNoticesService,
  rateEscalationDueMessage,
  rateEscalationNoticeKey,
} from './rate-escalation-notices.service.js';

const NOW = new Date('2026-11-13T06:00:00Z');
const AGENCY_A = 'agency-a';
const AGENCY_B = 'agency-b';

describe('notice text and keys', () => {
  it('names the client and the day, never a rate', () => {
    expect(rateEscalationDueMessage('Deepa Textiles', '2026-12-01')).toBe(
      'A rate escalation for Deepa Textiles is ready to propose. It takes effect on 1 Dec 2026.',
    );
    expect(rateEscalationNoticeKey('s1', '2026-12-01')).toBe('s1:2026-12-01');
  });

  it('names the agreement, client and expiry', () => {
    expect(
      agreementRenewalDueMessage('Deepa Textiles', 'MSA', '2026-12-01'),
    ).toBe(
      'The agreement "MSA" for Deepa Textiles expires on 1 Dec 2026 and needs renewing.',
    );
    expect(agreementRenewalNoticeKey('a1', '2026-12-01')).toBe(
      'agreement:a1:2026-12-01',
    );
  });
});

describe('RateEscalationNoticesService', () => {
  let user: { findMany: ReturnType<typeof vi.fn> };
  let escalation: { findMany: ReturnType<typeof vi.fn> };
  let agreement: { findMany: ReturnType<typeof vi.fn> };
  let createMany: ReturnType<typeof vi.fn>;
  let service: RateEscalationNoticesService;

  beforeEach(() => {
    user = { findMany: vi.fn() };
    escalation = { findMany: vi.fn().mockResolvedValue([]) };
    agreement = { findMany: vi.fn().mockResolvedValue([]) };
    createMany = vi
      .fn()
      .mockImplementation(({ data }: { data: unknown[] }) =>
        Promise.resolve({ count: data.length }),
      );
    // owners first (the job's own read), then the mute lookup of createNotifications
    user.findMany.mockImplementation((args: { where: { role?: string } }) =>
      args.where.role === 'BOSS'
        ? Promise.resolve([
            { id: 'o1', agencyId: AGENCY_A },
            { id: 'o2', agencyId: AGENCY_A },
            { id: 'o3', agencyId: AGENCY_B },
          ])
        : Promise.resolve([
            { id: 'o1', mutedNotificationKinds: [] },
            { id: 'o2', mutedNotificationKinds: ['RATE_ESCALATION_DUE'] },
            { id: 'o3', mutedNotificationKinds: [] },
            { id: 'm1', mutedNotificationKinds: [] },
          ]),
    );
    const prisma = {
      user,
      clientRateEscalation: escalation,
      clientAgreement: agreement,
      notification: { createMany },
    };
    service = new RateEscalationNoticesService(
      prisma as unknown as PrismaService,
      {
        get: vi.fn().mockResolvedValue(30),
      } as unknown as AppSettingsService,
    );
  });

  describe('raiseDue', () => {
    const schedule = (
      id: string,
      agencyId: string,
      archived: Date | null = null,
    ) => ({
      id,
      nextOn: new Date('2026-12-01T00:00:00Z'),
      client: {
        name: 'Deepa Textiles',
        agencyId,
        manager: { id: 'm1', archivedAt: archived },
      },
    });

    it('writes nothing when no schedule is ready', async () => {
      expect(await service.raiseDue(NOW)).toBe(0);
      expect(createMany).not.toHaveBeenCalled();
    });

    it('tells the owners of the clients own agency and its manager, skipping duplicates', async () => {
      escalation.findMany.mockResolvedValue([schedule('s1', AGENCY_A)]);
      const written = await service.raiseDue(NOW);
      const arg = createMany.mock.calls[0]?.[0] as {
        data: { userId: string; documentKey: string }[];
        skipDuplicates: boolean;
      };
      // o2 muted the kind; o3 belongs to another agency
      expect(arg.data.map((d) => d.userId).sort()).toEqual(['m1', 'o1']);
      expect(arg.data[0]?.documentKey).toBe('s1:2026-12-01');
      expect(arg.skipDuplicates).toBe(true);
      expect(written).toBe(2);
    });

    it('never tells an archived manager', async () => {
      escalation.findMany.mockResolvedValue([
        schedule('s1', AGENCY_A, new Date('2026-01-01T00:00:00Z')),
      ]);
      await service.raiseDue(NOW);
      const arg = createMany.mock.calls[0]?.[0] as {
        data: { userId: string }[];
      };
      expect(arg.data.map((d) => d.userId)).not.toContain('m1');
    });

    it('handles an agency with no owners', async () => {
      escalation.findMany.mockResolvedValue([schedule('s1', 'agency-none')]);
      await service.raiseDue(NOW);
      const arg = createMany.mock.calls[0]?.[0] as {
        data: { userId: string }[];
      };
      expect(arg.data.map((d) => d.userId)).toEqual(['m1']);
    });

    it('walks every page of ready schedules', async () => {
      const page = Array.from({ length: 100 }, (_, i) =>
        schedule(`s${i}`, AGENCY_A),
      );
      escalation.findMany
        .mockResolvedValueOnce(page)
        .mockResolvedValueOnce([schedule('last', AGENCY_A)]);
      await service.raiseDue(NOW);
      expect(escalation.findMany).toHaveBeenCalledTimes(2);
      const second = escalation.findMany.mock.calls[1]?.[0] as {
        cursor: { id: string };
        skip: number;
      };
      expect(second).toMatchObject({ cursor: { id: 's99' }, skip: 1 });
    });
  });

  describe('raiseAgreementsDue', () => {
    const due = (
      id: string,
      expiresOn: Date | null = new Date('2026-12-01T00:00:00Z'),
      archived: Date | null = null,
    ) => ({
      id,
      title: 'MSA',
      expiresOn,
      client: {
        name: 'Deepa Textiles',
        manager: { id: 'm1', archivedAt: archived },
      },
    });

    it('writes nothing when no agreement is due', async () => {
      expect(await service.raiseAgreementsDue(NOW)).toBe(0);
    });

    it('asks for each agency with owners, in its own window', async () => {
      await service.raiseAgreementsDue(NOW);
      expect(agreement.findMany).toHaveBeenCalledTimes(2);
    });

    it('tells owners and manager once per agreement and expiry day', async () => {
      agreement.findMany
        .mockResolvedValueOnce([due('a1')])
        .mockResolvedValueOnce([]);
      const written = await service.raiseAgreementsDue(NOW);
      const arg = createMany.mock.calls[0]?.[0] as {
        data: { userId: string; documentKey: string; kind: string }[];
      };
      expect(arg.data[0]).toMatchObject({
        kind: 'AGREEMENT_RENEWAL_DUE',
        documentKey: 'agreement:a1:2026-12-01',
      });
      expect(written).toBeGreaterThan(0);
    });

    it('skips an agreement with no expiry and an archived manager', async () => {
      agreement.findMany
        .mockResolvedValueOnce([
          due('a1', null),
          due('a2', undefined, new Date('2026-01-01T00:00:00Z')),
        ])
        .mockResolvedValueOnce([]);
      await service.raiseAgreementsDue(NOW);
      const arg = createMany.mock.calls[0]?.[0] as {
        data: { userId: string; documentKey: string }[];
      };
      expect(arg.data.every((d) => d.documentKey.includes('a2'))).toBe(true);
      expect(arg.data.map((d) => d.userId)).not.toContain('m1');
    });

    it('pages through a long list with a cursor', async () => {
      const page = Array.from({ length: 100 }, (_, i) => due(`a${i}`));
      agreement.findMany
        .mockResolvedValueOnce(page)
        .mockResolvedValueOnce([due('z')])
        .mockResolvedValueOnce([]);
      await service.raiseAgreementsDue(NOW);
      const second = agreement.findMany.mock.calls[1]?.[0] as {
        cursor: { id: string };
      };
      expect(second.cursor).toEqual({ id: 'a99' });
    });
  });
});
