import { describe, expect, it, vi } from 'vitest';
import {
  BadGatewayException,
  Logger,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  MAIL_SEND_FAILED,
  MailSendError,
  type MailService,
} from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { requirementReminderMail } from './requirement-reminder-mail.js';
import { RequirementReminderMailService } from './requirement-reminder-mail.service.js';

const base = {
  code: 7,
  title: 'Telecaller',
  client: 'Deepa Traders',
  openings: 2,
  senderName: 'Deepa',
  assigneeEmails: ['a@example.test', 'b@example.test'],
  managerEmail: 'mgr@example.test',
};

describe('requirementReminderMail (T-1768, FLOW-052)', () => {
  it('goes to the other assignees with the Manager in CC', () => {
    const m = requirementReminderMail(base)!;
    expect(m.to).toBe('a@example.test, b@example.test');
    expect(m.cc).toEqual(['mgr@example.test']);
    expect(m.subject).toBe('Reminder: Telecaller at Deepa Traders (REQ-0007)');
    expect(m.text).toContain('2 openings');
  });

  it('is null when nobody else is assigned, drops repeats and a Manager already in To', () => {
    expect(requirementReminderMail({ ...base, assigneeEmails: [] })).toBeNull();
    const m = requirementReminderMail({
      ...base,
      openings: 1,
      assigneeEmails: ['mgr@example.test', 'mgr@example.test'],
    })!;
    expect(m.to).toBe('mgr@example.test');
    expect(m.cc).toEqual([]);
    expect(m.text).toContain('1 opening.');
  });

  it('keeps a name on one line', () => {
    const m = requirementReminderMail({ ...base, title: 'A\r\nBcc: x' })!;
    expect(m.subject).not.toMatch(/[\r\n]/);
  });
});

describe('RequirementReminderMailService (T-1768)', () => {
  const caller = {
    id: 'u1',
    role: 'RECRUITER' as const,
    reportsToId: null,
    agencyId: 'a1',
  };
  const row = (assignedIds: string[]) => ({
    id: 'r1',
    code: 7,
    title: 'Telecaller',
    openings: 2,
    client: {
      name: 'Deepa Traders',
      manager: { email: 'mgr@example.test', archivedAt: null },
    },
    assignments: assignedIds.map((id) => ({
      user: {
        id,
        name: `Deepa ${id}`,
        email: `${id}@example.test`,
        archivedAt: null,
      },
    })),
  });
  const make = (
    found: unknown,
    send: () => Promise<{ messageId: string | null }> = () =>
      Promise.resolve({ messageId: 'm1' }),
    setUp = true,
  ) => {
    const create = vi.fn((_args: { data: Record<string, unknown> }) =>
      Promise.resolve({}),
    );
    const mailSend = vi.fn((_m: unknown) => send());
    const svc = new RequirementReminderMailService(
      {
        requirement: { findFirst: vi.fn().mockResolvedValue(found) },
        requirementReminderEmail: { create },
      } as unknown as PrismaService,
      { isSetUp: () => setUp, send: mailSend } as unknown as MailService,
    );
    return { svc, create, mailSend };
  };

  it('an assigned person sends, one SENT row is written, the sender is not a recipient', async () => {
    const { svc, create, mailSend } = make(row(['u1', 'u2']));
    await expect(svc.send(caller, 'r1')).resolves.toEqual({ recipients: 2 });
    const msg = mailSend.mock.calls[0]![0] as unknown as { to: string };
    expect(msg.to).toBe('u2@example.test');
    expect(create.mock.calls[0]![0].data).toMatchObject({
      sentById: 'u1',
      status: 'SENT',
    });
  });

  it('a person not assigned now is 403 and nothing is sent (the covered original, an unassigned Owner)', async () => {
    const { svc, create, mailSend } = make(row(['u2', 'u3']));
    await expect(svc.send(caller, 'r1')).rejects.toThrow(ForbiddenException);
    await expect(svc.send({ ...caller, role: 'BOSS' }, 'r1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(mailSend).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('outside scope is 404, mail not set up is 409, nobody else assigned is 409', async () => {
    await expect(make(null).svc.send(caller, 'r1')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      make(row(['u1']), undefined, false).svc.send(caller, 'r1'),
    ).rejects.toThrow(ConflictException);
    await expect(make(row(['u1'])).svc.send(caller, 'r1')).rejects.toThrow(
      'Nobody else',
    );
  });

  it('a refused relay is 502 and a FAILED row is written with the plain sentence, the reason only in the log (T-2398a)', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const raw = 'Invalid login: 535 smtp.example.com:587 auth refused';
    const { svc, create } = make(row(['u1', 'u2']), () =>
      Promise.reject(new MailSendError(raw)),
    );
    const sent = svc.send(caller, 'r1');
    await expect(sent).rejects.toThrow(BadGatewayException);
    await expect(sent).rejects.toThrow(
      'The email could not be sent. Try again later.',
    );
    const data = create.mock.calls[0]![0].data as { error: string };
    expect(data).toMatchObject({ status: 'FAILED', error: MAIL_SEND_FAILED });
    expect(data.error).not.toMatch(/smtp\.example\.com|587|535/);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(raw));
    warn.mockRestore();
  });
});
