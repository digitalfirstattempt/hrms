import { Logger } from '@nestjs/common';
import { AGENCY_UNCONFIRMED_KEEP_DAYS, PLATFORM_AGENCY_ID } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  AgencyRegistrationCleanupRunner,
  REGISTRATION_CLEANUP_TICK_MS,
} from './agency-registration-cleanup-runner.js';
import {
  AgencyRegistrationNoticesService,
  agencyRequestNoticeKey,
} from './agency-registration-notices.service.js';
import { approvedMail, rejectedMail, verificationMail } from './agency-registration-mail.js';

const created = vi.hoisted(() => vi.fn());
vi.mock('../common/create-notifications.js', () => ({ createNotifications: created }));

const NOW = new Date('2026-11-13T00:00:00Z');
const DAY = 86_400_000;

function setup() {
  const db = {
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]) },
    agencyRegistration: { findMany: vi.fn(), deleteMany: vi.fn() },
  };
  return { db, service: new AgencyRegistrationNoticesService(db as unknown as PrismaService) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

describe('confirmed', () => {
  it('gives every active platform admin one required notice per request, keyed so it is never repeated', async () => {
    const { service, db } = setup();
    await service.confirmed({ id: 'r1', code: 4, agencyName: 'Acme' });
    expect(db.user.findMany.mock.calls[0][0].where).toEqual({
      agencyId: PLATFORM_AGENCY_ID,
      role: 'BOSS',
      platformAdmin: true,
      archivedAt: null,
    });
    const [, rows, opts] = created.mock.calls[0];
    expect(rows.map((r: { userId: string }) => r.userId)).toEqual(['a1', 'a2']);
    expect(rows[0]).toMatchObject({ kind: 'AGENCY_REQUEST_PENDING', documentKey: agencyRequestNoticeKey('r1') });
    expect(rows[0].message).toContain('Acme');
    expect(opts).toEqual({ skipDuplicates: true });
  });

  it('never throws: a failed notice does not undo the email check', async () => {
    const { service, db } = setup();
    db.user.findMany.mockRejectedValue(new Error('db'));
    await expect(service.confirmed({ id: 'r1', code: 4, agencyName: 'A' })).resolves.toBeUndefined();
    created.mockRejectedValueOnce('x');
    await expect(service.confirmed({ id: 'r1', code: 4, agencyName: 'A' })).resolves.toBeUndefined();
  });
});

describe('purgeUnconfirmed', () => {
  it('deletes only unconfirmed requests whose link expired before the keep time', async () => {
    const { service, db } = setup();
    db.agencyRegistration.findMany.mockResolvedValueOnce([{ id: 'r1' }]);
    db.agencyRegistration.deleteMany.mockResolvedValue({ count: 1 });
    expect(await service.purgeUnconfirmed(NOW)).toBe(1);
    const cutoff = new Date(NOW.getTime() - AGENCY_UNCONFIRMED_KEEP_DAYS * DAY);
    expect(db.agencyRegistration.deleteMany.mock.calls[0][0].where).toEqual({
      id: { in: ['r1'] },
      status: 'PENDING_VERIFICATION',
      verifyExpiresAt: { lt: cutoff },
    });
  });

  it('does nothing when nothing is stale, and keeps going while batches are full', async () => {
    const { service, db } = setup();
    db.agencyRegistration.findMany.mockResolvedValueOnce([]);
    expect(await service.purgeUnconfirmed(NOW)).toBe(0);
    const full = Array.from({ length: 500 }, (_v, i) => ({ id: `r${i}` }));
    db.agencyRegistration.findMany.mockResolvedValueOnce(full).mockResolvedValueOnce([{ id: 'x' }]);
    db.agencyRegistration.deleteMany.mockResolvedValueOnce({ count: 500 }).mockResolvedValueOnce({ count: 1 });
    expect(await service.purgeUnconfirmed(NOW)).toBe(501);
  });
});

describe('cleanup runner', () => {
  afterEach(() => vi.useRealTimers());

  it('purges at start and every hour, starts once, and stops on destroy', async () => {
    vi.useFakeTimers();
    const purge = vi.fn().mockResolvedValue(0);
    const runner = new AgencyRegistrationCleanupRunner({ purgeUnconfirmed: purge } as never);
    runner.start();
    runner.start();
    expect(purge).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REGISTRATION_CLEANUP_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(REGISTRATION_CLEANUP_TICK_MS * 2);
    expect(purge).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('logs a failed tick without its message and keeps running', async () => {
    vi.useFakeTimers();
    const purge = vi.fn().mockRejectedValue(new Error('secret detail'));
    const runner = new AgencyRegistrationCleanupRunner({ purgeUnconfirmed: purge } as never);
    runner.start();
    await vi.advanceTimersByTimeAsync(1);
    const logged = vi.mocked(Logger.prototype.error).mock.calls[0][0];
    expect(String(logged)).toContain('Error');
    expect(String(logged)).not.toContain('secret detail');
    purge.mockRejectedValue('str');
    await vi.advanceTimersByTimeAsync(REGISTRATION_CLEANUP_TICK_MS);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[1][0])).toContain('unknown error');
    runner.onModuleDestroy();
  });
});

describe('registration mails', () => {
  it('address the applicant and carry only what they typed', () => {
    const v = verificationMail('a@b.test', 'Deepa', 'https://x/y');
    expect(v).toMatchObject({ to: 'a@b.test' });
    expect(v.text).toContain('https://x/y');
    expect(approvedMail('a@b.test', 'Deepa', 'Acme', 'https://x/login').subject).toBe('Acme is approved');
    expect(rejectedMail('a@b.test', 'Deepa', 'Acme', 'Too vague').text).toContain('Reason: Too vague');
  });
});
