import { describe, expect, it, vi } from 'vitest';
import {
  BadGatewayException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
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
    const service = new ReplacementReminderMailService(
      {
        replacementCase: { findFirst },
        replacementReminderEmail: { create },
      } as unknown as PrismaService,
      { isSetUp: () => setUp, send } as unknown as MailService,
    );
    return { service, findFirst, send, create };
  }

  it('sends and counts the addresses', async () => {
    const { service, send } = make(row());
    expect(await service.send(caller, 'c1')).toEqual({ recipients: 3 });
    expect(send).toHaveBeenCalledTimes(1);
  });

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

  it('still sends the answer when the log row cannot be written', async () => {
    const { service, create } = make(row());
    create.mockRejectedValue(new Error('db down'));
    expect(await service.send(caller, 'c1')).toEqual({ recipients: 3 });
  });
});
