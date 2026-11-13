import { Logger } from '@nestjs/common';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PresenceService } from './presence.service.js';

const NOW = new Date('2026-11-13T06:00:00Z');

function setup() {
  const prisma = { userPresence: { upsert: vi.fn().mockResolvedValue({ id: 'p1' }) } };
  const service = new PresenceService(prisma as unknown as PrismaService, { get: vi.fn() } as unknown as AppSettingsService);
  return { service, prisma };
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('touch', () => {
  it('writes the last-active time for the person and skips the write while a recent one stands', async () => {
    const { service, prisma } = setup();
    await service.touch('u1', NOW);
    await service.touch('u1', new Date(NOW.getTime() + 1000));
    expect(prisma.userPresence.upsert).toHaveBeenCalledOnce();
    expect(prisma.userPresence.upsert.mock.calls[0][0]).toMatchObject({ where: { userId: 'u1' }, create: { userId: 'u1', lastActiveAt: NOW }, update: { lastActiveAt: NOW } });
    await service.touch('u2', NOW);
    expect(prisma.userPresence.upsert).toHaveBeenCalledTimes(2);
  });

  it('a failed write never fails the request: it is logged by error name only and tried again on the next request', async () => {
    const { service, prisma } = setup();
    prisma.userPresence.upsert.mockRejectedValueOnce(new TypeError('secret detail')).mockRejectedValueOnce('plain').mockResolvedValue({ id: 'p1' });
    await expect(service.touch('u1', NOW)).resolves.toBeUndefined();
    expect(String(vi.mocked(Logger.prototype.warn).mock.calls[0][0])).toContain('TypeError');
    expect(String(vi.mocked(Logger.prototype.warn).mock.calls[0][0])).not.toContain('secret detail');
    await service.touch('u1', new Date(NOW.getTime() + 1000));
    expect(String(vi.mocked(Logger.prototype.warn).mock.calls[1][0])).toContain('unknown error');
    await service.touch('u1', new Date(NOW.getTime() + 2000));
    expect(prisma.userPresence.upsert).toHaveBeenCalledTimes(3);
  });
});
