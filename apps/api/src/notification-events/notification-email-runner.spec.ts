import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  MailSendError,
  type MailService,
} from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { NotificationEmailRunner } from './notification-email-runner.js';

const RAW = 'connect ECONNREFUSED smtp.example.com:587';

const queued = (id: string, archivedAt: Date | null = null) => ({
  id,
  kind: 'TASK_ASSIGNED',
  subject: 'A task for you',
  text: 'Deepa gave you a task.',
  cc: [],
  user: { email: 'deepa@example.test', archivedAt },
  vendorUser: null,
});

function setup(rows: unknown[], send: () => Promise<unknown>, setUp = true) {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEmail: {
      findMany: vi.fn().mockResolvedValue(rows),
      updateMany,
    },
  } as unknown as PrismaService;
  const mail = {
    isSetUp: () => setUp,
    send: vi.fn(send),
  } as unknown as MailService;
  const config = {
    getOrThrow: () => 'http://localhost:3000/',
  } as unknown as ConfigService;
  return {
    runner: new NotificationEmailRunner(prisma, mail, config),
    updateMany,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('NotificationEmailRunner sending (T-2148, T-2398a)', () => {
  it('settles a refused send as FAILED with the plain sentence and logs the relay reason', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { runner, updateMany } = setup([queued('e1')], () =>
      Promise.reject(new MailSendError(RAW)),
    );
    await expect(runner.tick()).resolves.toBe(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'e1', status: 'PENDING' },
      data: { status: 'FAILED', error: MAIL_SEND_FAILED, sentAt: null },
    });
    const stored = JSON.stringify(updateMany.mock.calls);
    expect(stored).not.toMatch(/smtp\.example\.com|587|ECONNREFUSED/);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(RAW));
  });

  it('settles a sent email as SENT with no error', async () => {
    const { runner, updateMany } = setup([queued('e1')], () =>
      Promise.resolve({ messageId: '<id@x>' }),
    );
    await runner.tick();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'e1', status: 'PENDING' },
      data: expect.objectContaining({ status: 'SENT', error: null }),
    });
  });

  it('keeps its own skip sentence for an archived recipient and sends nothing', async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const { runner, updateMany } = setup(
      [queued('e1', new Date('2026-11-01T00:00:00Z'))],
      send,
    );
    await runner.tick();
    expect(send).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'e1', status: 'PENDING' },
      data: {
        status: 'SKIPPED',
        error: 'The person is archived.',
        sentAt: null,
      },
    });
  });

  it('skips every queued email with MAIL_NOT_SET_UP while mail is not set up', async () => {
    const { runner, updateMany } = setup(
      [queued('e1')],
      () => Promise.resolve({}),
      false,
    );
    await runner.tick();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['e1'] }, status: 'PENDING' },
      data: { status: 'SKIPPED', error: MAIL_NOT_SET_UP },
    });
  });

  it('stops the tick, settles nothing and logs only the error name on a non-mail error', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { runner, updateMany } = setup([queued('e1')], () =>
      Promise.reject(new TypeError('boom at smtp.example.com')),
    );
    await expect(runner.tick()).resolves.toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      'Notification email tick failed: TypeError',
    );
  });
});
