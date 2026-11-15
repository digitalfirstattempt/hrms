import { describe, expect, it, vi } from 'vitest';
import {
  BadGatewayException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { MailSendError, type MailService } from '../mail/mail.service.js';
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
    const send = vi.fn().mockResolvedValue({ messageId: null });
    const service = new ReplacementReminderMailService(
      { replacementCase: { findFirst } } as unknown as PrismaService,
      { isSetUp: () => setUp, send } as unknown as MailService,
    );
    return { service, findFirst, send };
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
    expect(off.findFirst).not.toHaveBeenCalled();
    const refused = make(row());
    refused.send.mockRejectedValue(new MailSendError('refused'));
    await expect(refused.service.send(caller, 'c1')).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });
});
