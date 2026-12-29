import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { createNotifications } from '../common/create-notifications.js';
import { sentenceDay, toDbDate } from '../common/date-only.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { renewalOpenWhere } from './agreement-expiry.js';
import { readyToPropose } from './client-rate-escalations.service.js';
import {
  RateEscalationNoticesService,
  agreementRenewalDueMessage,
  agreementRenewalNoticeKey,
  rateEscalationDueMessage,
  rateEscalationNoticeKey,
} from './rate-escalation-notices.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn((_db: unknown, rows: readonly unknown[]) =>
    Promise.resolve(rows.length),
  ),
}));

const A1 = '00000000-0000-4000-8000-000000000001';
const A2 = '00000000-0000-4000-8000-000000000002';

type Notice = {
  userId: string;
  kind: string;
  documentKey: string;
  message: string;
};
const writtenRows = (call = 0) =>
  vi.mocked(createNotifications).mock.calls[call]?.[1] as unknown as Notice[];

function setup(owners: { id: string; agencyId: string }[] = []) {
  const db = {
    user: { findMany: vi.fn().mockResolvedValue(owners) },
    clientRateEscalation: { findMany: vi.fn().mockResolvedValue([]) },
    clientAgreement: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const settings = { get: vi.fn().mockResolvedValue(30) };
  const service = new RateEscalationNoticesService(
    db as unknown as PrismaService,
    settings as unknown as AppSettingsService,
  );
  return { db, settings, service };
}

const manager = (id: string, archived = false) => ({
  id,
  archivedAt: archived ? new Date('2026-01-01T00:00:00Z') : null,
});
const schedule = (
  id: string,
  nextOn: string,
  agencyId: string,
  mgr = manager('m1'),
) => ({
  id,
  nextOn: toDbDate(nextOn),
  client: { id: `c-${id}`, name: 'Acme', agencyId, manager: mgr },
});

beforeEach(() => {
  vi.mocked(createNotifications).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('notice sentences and keys', () => {
  it('names the client and the day of a rate escalation, never a rate', () => {
    expect(rateEscalationDueMessage('Acme', '2027-01-01')).toBe(
      `A rate escalation for Acme is ready to propose. It takes effect on ${sentenceDay('2027-01-01')}.`,
    );
    expect(rateEscalationNoticeKey('s1', '2027-01-01')).toBe('s1:2027-01-01');
  });

  it('names the client, agreement and expiry day of a renewal notice', () => {
    expect(agreementRenewalDueMessage('Acme', 'MSA', '2027-01-15')).toBe(
      `The agreement "MSA" for Acme expires on ${sentenceDay('2027-01-15')} and needs renewing.`,
    );
    expect(agreementRenewalNoticeKey('ag1', '2027-01-15')).toBe(
      'agreement:ag1:2027-01-15',
    );
  });
});

describe('RateEscalationNoticesService.raiseDue', () => {
  it('tells the agency Owners and the Manager once each, even when the Manager is an Owner', async () => {
    const { db, service } = setup([
      { id: 'o1', agencyId: A1 },
      { id: 'o2', agencyId: A1 },
    ]);
    db.clientRateEscalation.findMany.mockResolvedValue([
      schedule('s1', '2027-01-01', A1, manager('o1')),
    ]);
    const written = await service.raiseDue(new Date('2026-12-06T04:30:00Z'));
    expect(written).toBe(2);
    const rows = writtenRows();
    expect(rows.map((r) => r.userId).sort()).toEqual(['o1', 'o2']);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        kind: 'RATE_ESCALATION_DUE',
        clientId: 'c-s1',
        documentKey: 's1:2027-01-01',
        message: rateEscalationDueMessage('Acme', '2027-01-01'),
      }),
    );
    expect(vi.mocked(createNotifications).mock.calls[0]?.[2]).toEqual({
      skipDuplicates: true,
    });
  });

  it('reads only active Owners', async () => {
    const { db, service } = setup();
    await service.raiseDue(new Date('2026-12-06T04:30:00Z'));
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: { role: 'BOSS', archivedAt: null },
      select: { id: true, agencyId: true },
    });
  });

  it('never tells an archived Manager or the Owners of another agency', async () => {
    const { db, service } = setup([
      { id: 'o1', agencyId: A1 },
      { id: 'o2', agencyId: A2 },
    ]);
    db.clientRateEscalation.findMany.mockResolvedValue([
      schedule('s1', '2027-01-01', A2, manager('m1', true)),
    ]);
    await service.raiseDue(new Date('2026-12-06T04:30:00Z'));
    expect(writtenRows().map((r) => r.userId)).toEqual(['o2']);
  });

  it('tells the Manager when the agency has no active Owner', async () => {
    const { db, service } = setup([]);
    db.clientRateEscalation.findMany.mockResolvedValue([
      schedule('s1', '2027-01-01', A1, manager('m1')),
    ]);
    await service.raiseDue(new Date('2026-12-06T04:30:00Z'));
    expect(writtenRows().map((r) => r.userId)).toEqual(['m1']);
  });

  it('writes nothing and returns 0 when no schedule is ready', async () => {
    const { db, service } = setup([{ id: 'o1', agencyId: A1 }]);
    expect(await service.raiseDue(new Date('2026-12-06T04:30:00Z'))).toBe(0);
    expect(db.clientRateEscalation.findMany).toHaveBeenCalledTimes(1);
  });

  it('asks for ready schedules of live clients on the India day, not the UTC day', async () => {
    const { db, service } = setup();
    await service.raiseDue(new Date('2026-12-05T20:00:00Z'));
    expect(db.clientRateEscalation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [readyToPropose('2026-12-06'), { client: { archivedAt: null } }],
        },
        orderBy: { id: 'asc' },
        take: 100,
      }),
    );
  });

  it('stops after a short page of 99', async () => {
    const { db, service } = setup([{ id: 'o1', agencyId: A1 }]);
    const page = Array.from({ length: 99 }, (_, i) =>
      schedule(`s${i}`, '2027-01-01', A1),
    );
    db.clientRateEscalation.findMany.mockResolvedValueOnce(page);
    const written = await service.raiseDue(new Date('2026-12-06T04:30:00Z'));
    expect(db.clientRateEscalation.findMany).toHaveBeenCalledTimes(1);
    expect(written).toBe(99 * 2);
  });

  it('pages by 100 with a cursor on the last id and sums the pages', async () => {
    const { db, service } = setup([{ id: 'o1', agencyId: A1 }]);
    const page = Array.from({ length: 100 }, (_, i) =>
      schedule(`s${String(i).padStart(3, '0')}`, '2027-01-01', A1),
    );
    db.clientRateEscalation.findMany
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce([]);
    const written = await service.raiseDue(new Date('2026-12-06T04:30:00Z'));
    expect(db.clientRateEscalation.findMany).toHaveBeenCalledTimes(2);
    expect(
      db.clientRateEscalation.findMany.mock.calls[0]?.[0],
    ).not.toHaveProperty('cursor');
    expect(db.clientRateEscalation.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: { id: 's099' }, skip: 1 }),
    );
    expect(written).toBe(200);
  });

  it('keys a repeating schedule by its next day, so the next occurrence is told again', async () => {
    const { db, service } = setup([{ id: 'o1', agencyId: A1 }]);
    db.clientRateEscalation.findMany.mockResolvedValue([
      schedule('s1', '2026-12-31', A1),
    ]);
    await service.raiseDue(new Date('2026-12-06T04:30:00Z'));
    expect(writtenRows()[0]?.documentKey).toBe('s1:2026-12-31');
    expect(writtenRows()[0]?.message).toContain(sentenceDay('2026-12-31'));
  });
});

const agreement = (
  id: string,
  expiresOn: string | null,
  mgr = manager('m1'),
) => ({
  id,
  title: 'MSA',
  expiresOn: expiresOn ? toDbDate(expiresOn) : null,
  client: { name: 'Acme', manager: mgr },
});

describe('RateEscalationNoticesService.raiseAgreementsDue', () => {
  it('tells the Manager and the agency Owners once per agreement in the agency window', async () => {
    const { db, settings, service } = setup([
      { id: 'o1', agencyId: A1 },
      { id: 'o2', agencyId: A1 },
    ]);
    settings.get.mockResolvedValue(45);
    db.clientAgreement.findMany.mockResolvedValue([
      agreement('ag1', '2027-01-15'),
    ]);
    const written = await service.raiseAgreementsDue(
      new Date('2026-12-06T04:30:00Z'),
    );
    expect(settings.get).toHaveBeenCalledWith('clients.contractAlertDays', A1);
    expect(db.clientAgreement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            renewalOpenWhere('2026-12-06', 45),
            { client: { agencyId: A1 } },
          ],
        },
        orderBy: { id: 'asc' },
        take: 100,
      }),
    );
    expect(written).toBe(3);
    expect(
      writtenRows()
        .map((r) => r.userId)
        .sort(),
    ).toEqual(['m1', 'o1', 'o2']);
    expect(writtenRows()[0]).toEqual(
      expect.objectContaining({
        kind: 'AGREEMENT_RENEWAL_DUE',
        documentKey: 'agreement:ag1:2027-01-15',
        message: agreementRenewalDueMessage('Acme', 'MSA', '2027-01-15'),
      }),
    );
    expect(vi.mocked(createNotifications).mock.calls[0]?.[2]).toEqual({
      skipDuplicates: true,
    });
  });

  it('uses each agency window and keeps agencies apart', async () => {
    const { db, settings, service } = setup([
      { id: 'o1', agencyId: A1 },
      { id: 'o2', agencyId: A2 },
    ]);
    settings.get.mockImplementation((_key: string, agencyId: string) =>
      Promise.resolve(agencyId === A1 ? 10 : 60),
    );
    db.clientAgreement.findMany.mockImplementation(
      (args: { where: { AND: [unknown, { client: { agencyId: string } }] } }) =>
        Promise.resolve(
          args.where.AND[1].client.agencyId === A1
            ? [agreement('ag1', '2026-12-10', manager('m1', true))]
            : [],
        ),
    );
    await service.raiseAgreementsDue(new Date('2026-12-06T04:30:00Z'));
    expect(settings.get).toHaveBeenCalledWith('clients.contractAlertDays', A1);
    expect(settings.get).toHaveBeenCalledWith('clients.contractAlertDays', A2);
    expect(db.clientAgreement.findMany).toHaveBeenCalledTimes(2);
    expect(writtenRows().map((r) => r.userId)).toEqual(['o1']);
  });

  it('skips an agreement with no expiry date, and tells only the Owners when the Manager is archived', async () => {
    const { db, service } = setup([{ id: 'o1', agencyId: A1 }]);
    db.clientAgreement.findMany.mockResolvedValue([
      agreement('ag0', null),
      agreement('ag1', '2027-01-15', manager('m1', true)),
    ]);
    await service.raiseAgreementsDue(new Date('2026-12-06T04:30:00Z'));
    const rows = writtenRows();
    expect(rows.map((r) => r.documentKey)).toEqual([
      'agreement:ag1:2027-01-15',
    ]);
    expect(rows.map((r) => r.userId)).toEqual(['o1']);
  });

  it('does not tell a Manager twice when the Manager is also an Owner', async () => {
    const { db, service } = setup([{ id: 'o1', agencyId: A1 }]);
    db.clientAgreement.findMany.mockResolvedValue([
      agreement('ag1', '2027-01-15', manager('o1')),
    ]);
    expect(
      await service.raiseAgreementsDue(new Date('2026-12-06T04:30:00Z')),
    ).toBe(1);
  });

  it('pages with a cursor on the agreement id and stops on a short page', async () => {
    const { db, service } = setup([{ id: 'o1', agencyId: A1 }]);
    const first = Array.from({ length: 100 }, (_, i) =>
      agreement(`ag${String(i).padStart(3, '0')}`, '2027-01-15'),
    );
    const second = [
      agreement('ag100', '2027-01-15'),
      agreement('ag101', '2027-01-15'),
      agreement('ag102', '2027-01-15'),
    ];
    db.clientAgreement.findMany
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const written = await service.raiseAgreementsDue(
      new Date('2026-12-06T04:30:00Z'),
    );
    expect(db.clientAgreement.findMany).toHaveBeenCalledTimes(2);
    expect(db.clientAgreement.findMany.mock.calls[0]?.[0]).not.toHaveProperty(
      'cursor',
    );
    expect(db.clientAgreement.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: { id: 'ag099' }, skip: 1 }),
    );
    // One Manager and one Owner per agreement.
    expect(written).toBe(103 * 2);
  });

  it('uses the India day for today', async () => {
    const { db, service } = setup([{ id: 'o1', agencyId: A1 }]);
    await service.raiseAgreementsDue(new Date('2026-12-05T20:00:00Z'));
    expect(db.clientAgreement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            renewalOpenWhere('2026-12-06', 30),
            { client: { agencyId: A1 } },
          ],
        },
      }),
    );
  });
});
