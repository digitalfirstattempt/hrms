import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BadGatewayException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { joiningsReach } from '../joinings/joinings-reach.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  MailSendError,
  type MailService,
} from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { replacementReminderMail } from './replacement-reminder-mail.js';
import { ReplacementReminderMailService } from './replacement-reminder-mail.service.js';

const base = {
  candidate: 'Deepa',
  client: 'Acme',
  deadlineOn: '2026-11-20',
  recruiterEmail: 'rec@example.test',
  vendorEmail: 'vendor@example.test',
  managerEmail: 'mgr@example.test',
};

describe('replacementReminderMail (T-1719)', () => {
  it('goes to the recruiter and vendor with the Manager in CC', () => {
    const m = replacementReminderMail(base);
    expect(m.to).toBe('rec@example.test, vendor@example.test');
    expect(m.cc).toEqual(['mgr@example.test']);
    expect(m.subject).toContain('Deepa at Acme');
    expect(m.text).toContain('20 Nov 2026');
  });

  it('leaves out a missing vendor and never repeats an address', () => {
    const m = replacementReminderMail({
      ...base,
      vendorEmail: null,
      managerEmail: 'rec@example.test',
    });
    expect(m.to).toBe('rec@example.test');
    expect(m.cc).toEqual([]);
  });

  it('keeps a name on one line', () => {
    const m = replacementReminderMail({ ...base, candidate: 'A\r\nBcc: x' });
    expect(m.subject).not.toMatch(/[\r\n]/);
  });
});

describe('ReplacementReminderMailService (T-1719)', () => {
  const caller = {
    id: 'u',
    role: 'RECRUITER',
    reportsToId: null,
    agencyId: 'a',
    recordScope: null,
    branch: null,
  } as const;
  const row = (status = 'OPEN') => ({
    id: 'c1',
    status,
    deadlineOn: new Date('2026-11-20T00:00:00Z'),
    originalJoining: {
      submission: {
        owner: { email: base.recruiterEmail },
        candidate: {
          name: 'Deepa',
          vendor: { contactEmail: base.vendorEmail },
        },
        requirement: {
          showClientName: true,
          client: {
            name: 'Acme',
            manager: { email: base.managerEmail, archivedAt: null },
          },
        },
      },
    },
  });
  function make(found: unknown, setUp = true) {
    const findFirst = vi.fn().mockResolvedValue(found);
    const send = vi.fn().mockResolvedValue({ messageId: 'm1' });
    const create = vi.fn().mockResolvedValue({});
    const recent = vi.fn().mockResolvedValue(null);
    // The locked check runs in a transaction on the case row (the payout audit); the history row stays on the client.
    const sql: string[] = [];
    const current = vi.fn().mockResolvedValue({ status: 'OPEN' });
    const tx = {
      $queryRaw: vi.fn().mockImplementation(async (parts: string[]) => {
        sql.push(parts.join('?'));
        return [];
      }),
      replacementCase: { findUnique: current },
      replacementReminderEmail: { findFirst: recent },
    };
    const $transaction = vi
      .fn()
      .mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
    const service = new ReplacementReminderMailService(
      {
        replacementCase: { findFirst },
        replacementReminderEmail: { create, findFirst: recent },
        $transaction,
      } as unknown as PrismaService,
      { isSetUp: () => setUp, send } as unknown as MailService,
    );
    return {
      service,
      findFirst,
      send,
      create,
      recent,
      sql,
      current,
      $transaction,
    };
  }

  it('sends and counts the addresses', async () => {
    const { service, send } = make(row());
    expect(await service.send(caller, 'c1')).toEqual({ recipients: 3 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    [base.vendorEmail, 'Confidential Client'],
    [null, 'Acme'],
  ])(
    'with the client hidden and vendor email %s names %s (T-2507)',
    async (contactEmail, shown) => {
      const found = row();
      const submission = {
        ...found.originalJoining.submission,
        candidate: { name: 'Deepa', vendor: { contactEmail } },
        requirement: {
          ...found.originalJoining.submission.requirement,
          showClientName: false,
        },
      };
      const { service, send } = make({
        ...found,
        originalJoining: { submission },
      });
      await service.send(caller, 'c1');
      const mail = send.mock.calls[0]![0] as { subject: string; text: string };
      expect(mail.subject).toContain(`Deepa at ${shown}`);
      expect(mail.text).toContain(`Deepa left ${shown},`);
    },
  );

  it('reads the case through the caller write scope', async () => {
    const { service, findFirst } = make(row());
    await service.send(caller, 'c1');
    expect(JSON.stringify(findFirst.mock.calls[0]![0].where)).toContain(
      '"ownerId":"u"',
    );
  });

  it('is a 404 outside scope, 409 when closed or mail is off, 502 on a relay refusal', async () => {
    await expect(make(null).service.send(caller, 'c1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      make(row('FULFILLED')).service.send(caller, 'c1'),
    ).rejects.toBeInstanceOf(ConflictException);
    const off = make(row(), false);
    await expect(off.service.send(caller, 'c1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(off.send).not.toHaveBeenCalled();
    const refused = make(row());
    refused.send.mockRejectedValue(new MailSendError('refused'));
    await expect(refused.service.send(caller, 'c1')).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  describe('scope before mail set-up (T-2402)', () => {
    it.each([true, false])(
      'gives an out-of-scope caller 404 when mail set up is %s',
      async (setUp) => {
        const outside = make(null, setUp);
        const error = await outside.service
          .send(caller, 'c1')
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(NotFoundException);
        expect((error as NotFoundException).getStatus()).toBe(404);
        expect(outside.findFirst).toHaveBeenCalledTimes(1);
        expect(outside.send).not.toHaveBeenCalled();
      },
    );

    it('gives an in-scope caller 409 "not set up" when mail is off, after the scoped read', async () => {
      const off = make(row(), false);
      const error = await off.service.send(caller, 'c1').catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(MAIL_NOT_SET_UP);
      expect(off.findFirst).toHaveBeenCalledTimes(1);
    });

    it('answers "closed" before "not set up" for a closed case with mail off', async () => {
      const error = await make(row('FULFILLED'), false)
        .service.send(caller, 'c1')
        .catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).not.toBe(MAIL_NOT_SET_UP);
    });
  });

  it('logs who sent it, to whom and the relay id when it is accepted', async () => {
    const { service, create } = make(row());
    await service.send(caller, 'c1');
    expect(create).toHaveBeenCalledTimes(1);
    const data = create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      replacementCaseId: 'c1',
      sentById: 'u',
      status: 'SENT',
      providerMessageId: 'm1',
      toEmails: 'rec@example.test, vendor@example.test',
      ccEmails: 'mgr@example.test',
    });
  });

  it('logs a refused attempt as FAILED with the plain sentence, never the relay detail, and still answers 502 (T-2414)', async () => {
    const refused = make(row());
    refused.send.mockRejectedValue(
      new MailSendError('connect ECONNREFUSED 127.0.0.1:2599'),
    );
    await expect(refused.service.send(caller, 'c1')).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    const data = refused.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ status: 'FAILED', error: MAIL_SEND_FAILED });
    expect(JSON.stringify(data)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1/);
  });

  it('writes no log row for a 404, a closed case or mail not set up', async () => {
    const a = make(null);
    await a.service.send(caller, 'c1').catch(() => undefined);
    const b = make(row('FULFILLED'));
    await b.service.send(caller, 'c1').catch(() => undefined);
    const c = make(row(), false);
    await c.service.send(caller, 'c1').catch(() => undefined);
    expect(a.create).not.toHaveBeenCalled();
    expect(b.create).not.toHaveBeenCalled();
    expect(c.create).not.toHaveBeenCalled();
  });

  it('locks the case row for the check, the send and the history row, so a second quick click cannot send twice (the payout audit)', async () => {
    const m = make(row());
    const order: string[] = [];
    m.recent.mockImplementation(async () => {
      order.push(`check after ${m.sql.length} lock`);
      return null;
    });
    m.send.mockImplementation(async () => {
      order.push('send');
      return { messageId: 'm1' };
    });
    m.create.mockImplementation(async () => {
      order.push('history');
      return {};
    });
    await m.service.send(caller, 'c1');
    expect(m.sql).toEqual([
      'SELECT "id" FROM "replacement_cases" WHERE "id" = ? FOR NO KEY UPDATE',
    ]);
    expect(order).toEqual(['check after 1 lock', 'send', 'history']);
    expect(m.$transaction.mock.calls[0][1]).toMatchObject({ timeout: 60_000 });
  });

  it('the second click, once the first commits, finds its SENT row under the lock: 409, nothing sent', async () => {
    const m = make(row());
    m.recent.mockResolvedValue({ id: 'r1' });
    await expect(m.service.send(caller, 'c1')).rejects.toThrow(
      new ConflictException(
        'A reminder for this case was sent a moment ago. Wait a few minutes before sending another.',
      ),
    );
    expect(m.sql).toHaveLength(1);
    expect(m.send).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
  });

  it('a case closed between the read and the lock is a 409 and sends nothing', async () => {
    const m = make(row());
    m.current.mockResolvedValue({ status: 'FULFILLED' });
    await expect(m.service.send(caller, 'c1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(m.send).not.toHaveBeenCalled();
  });

  it('rejects a second reminder inside the window with 409 and sends nothing (dedupe)', async () => {
    const { service, send, create, recent } = make(row());
    recent.mockResolvedValue({ id: 'h1' });
    const error = await service.send(caller, 'c1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(send).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    const where = recent.mock.calls[0]![0].where;
    expect(where).toMatchObject({ replacementCaseId: 'c1', status: 'SENT' });
    expect(where.createdAt.gte).toBeInstanceOf(Date);
  });

  it('rethrows a non-mail error unrecorded instead of answering 502', async () => {
    const { service, send, create } = make(row());
    send.mockRejectedValue(new TypeError('bug'));
    await expect(service.send(caller, 'c1')).rejects.toThrow('bug');
    expect(create).not.toHaveBeenCalled();
  });

  it('still sends the answer when the log row cannot be written', async () => {
    const { service, create } = make(row());
    create.mockRejectedValue(new Error('db down'));
    expect(await service.send(caller, 'c1')).toEqual({ recipients: 3 });
  });
});

describe('ReplacementReminderMailService branches (r2-20)', () => {
  const caller = {
    id: 'u',
    role: 'TL',
    reportsToId: null,
    agencyId: 'a',
    recordScope: null,
    branch: null,
  } as const;
  const row = (
    over: {
      vendor?: { contactEmail: string } | null;
      manager?: { email: string; archivedAt: Date | null };
    } = {},
  ) => ({
    id: 'c1',
    status: 'OPEN',
    deadlineOn: new Date('2026-11-20T00:00:00Z'),
    originalJoining: {
      submission: {
        owner: { email: base.recruiterEmail },
        candidate: {
          name: 'Deepa',
          vendor:
            over.vendor === undefined
              ? { contactEmail: base.vendorEmail }
              : over.vendor,
        },
        requirement: {
          showClientName: true,
          client: {
            name: 'Acme',
            manager: over.manager ?? {
              email: base.managerEmail,
              archivedAt: null,
            },
          },
        },
      },
    },
  });
  function make(found: unknown = row()) {
    const findFirst = vi.fn().mockResolvedValue(found);
    const send = vi.fn().mockResolvedValue({ messageId: 'm1' });
    const create = vi.fn().mockResolvedValue({});
    const recent = vi.fn().mockResolvedValue(null);
    // The locked check runs in a transaction on the case row (the payout audit); the history row stays on the client.
    const sql: string[] = [];
    const current = vi.fn().mockResolvedValue({ status: 'OPEN' });
    const tx = {
      $queryRaw: vi.fn().mockImplementation(async (parts: string[]) => {
        sql.push(parts.join('?'));
        return [];
      }),
      replacementCase: { findUnique: current },
      replacementReminderEmail: { findFirst: recent },
    };
    const $transaction = vi
      .fn()
      .mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
    const service = new ReplacementReminderMailService(
      {
        replacementCase: { findFirst },
        replacementReminderEmail: { create, findFirst: recent },
        $transaction,
      } as unknown as PrismaService,
      { isSetUp: () => true, send } as unknown as MailService,
    );
    return {
      service,
      findFirst,
      send,
      create,
      recent,
      sql,
      current,
      $transaction,
    };
  }
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  afterEach(() => warn.mockClear());

  it('reads the case under the joining write scope and the live rule', async () => {
    const { service, findFirst } = make();
    await service.send(caller, 'c1');
    expect(findFirst.mock.calls[0]![0].where).toEqual({
      AND: [
        { id: 'c1' },
        {
          originalJoining: {
            AND: [joiningsReach(caller, true), { submission: LIVE_SUBMISSION }],
          },
        },
      ],
    });
  });

  it('sends without a vendor address when the candidate has no vendor', async () => {
    const { service, send, create } = make(row({ vendor: null }));
    expect(await service.send(caller, 'c1')).toEqual({ recipients: 2 });
    expect(send.mock.calls[0]![0].to).toBe('rec@example.test');
    expect(create.mock.calls[0]![0].data.toEmails).toBe('rec@example.test');
  });

  it('leaves an archived Manager out of CC and keeps an active one', async () => {
    const archived = make(
      row({ manager: { email: base.managerEmail, archivedAt: new Date() } }),
    );
    expect(await archived.service.send(caller, 'c1')).toEqual({
      recipients: 2,
    });
    expect(archived.send.mock.calls[0]![0].cc).toEqual([]);
    expect(archived.create.mock.calls[0]![0].data.ccEmails).toBe('');
    const active = make();
    await active.service.send(caller, 'c1');
    expect(active.send.mock.calls[0]![0].cc).toEqual(['mgr@example.test']);
    expect(active.create.mock.calls[0]![0].data.ccEmails).toBe(
      'mgr@example.test',
    );
  });

  it('counts the To list plus the CC list', async () => {
    const both = make();
    expect(await both.service.send(caller, 'c1')).toEqual({ recipients: 3 });
    const recruiterOnly = make(
      row({
        vendor: null,
        manager: { email: base.managerEmail, archivedAt: new Date() },
      }),
    );
    expect(await recruiterOnly.service.send(caller, 'c1')).toEqual({
      recipients: 1,
    });
  });

  it('stores the SENT row with no error, and a null relay id when the relay gives none', async () => {
    const withId = make();
    await withId.service.send(caller, 'c1');
    expect(withId.create.mock.calls[0]![0].data).toMatchObject({
      status: 'SENT',
      error: null,
      providerMessageId: 'm1',
      subject: expect.stringContaining('Deepa at Acme'),
    });
    const noId = make();
    noId.send.mockResolvedValue({});
    await noId.service.send(caller, 'c1');
    expect(noId.create.mock.calls[0]![0].data.providerMessageId).toBeNull();
    const noReply = make();
    noReply.send.mockResolvedValue(undefined);
    expect(await noReply.service.send(caller, 'c1')).toEqual({ recipients: 3 });
    expect(noReply.create.mock.calls[0]![0].data.providerMessageId).toBeNull();
  });

  it('logs the relay reason, not the stored row, when the relay refuses', async () => {
    const failing = make();
    failing.send.mockRejectedValue(new MailSendError('relay down'));
    await expect(failing.service.send(caller, 'c1')).rejects.toThrow(
      new BadGatewayException('The email could not be sent. Try again later.'),
    );
    expect(warn).toHaveBeenCalledWith(
      'Replacement reminder email failed: relay down',
    );
    const data = failing.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      status: 'FAILED',
      error: MAIL_SEND_FAILED,
      providerMessageId: null,
    });
    expect(JSON.stringify(data)).not.toContain('relay down');
  });

  it('rethrows an error that is not a MailSendError and writes no history row', async () => {
    const { service, send, create } = make();
    send.mockRejectedValue(new Error('socket hang up'));
    await expect(service.send(caller, 'c1')).rejects.toThrow('socket hang up');
    expect(create).not.toHaveBeenCalled();
  });

  it('passes a Conflict from the mail service through, with no history row and no 502', async () => {
    const { service, send, create } = make();
    send.mockRejectedValue(new ConflictException(MAIL_NOT_SET_UP));
    const error = await service.send(caller, 'c1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(MAIL_NOT_SET_UP);
    expect(create).not.toHaveBeenCalled();
  });

  it('answers 502 even when the FAILED history row cannot be written, and logs it', async () => {
    const { service, send, create } = make();
    send.mockRejectedValue(new MailSendError('relay down'));
    create.mockRejectedValue(new Error('db down'));
    await expect(service.send(caller, 'c1')).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Replacement reminder send history not saved'),
    );
  });

  it('writes no history row and sends nothing for a 404', async () => {
    const { service, send, create } = make(null);
    await expect(service.send(caller, 'c1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(send).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});
