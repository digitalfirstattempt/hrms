import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requirementScope } from '../common/data-scope.js';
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

// Real by default; one test hands back a message the helper type allows but never builds (no `cc` key).
vi.mock('./requirement-reminder-mail.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./requirement-reminder-mail.js')>();
  return {
    ...actual,
    requirementReminderMail: vi.fn(actual.requirementReminderMail),
  };
});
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

describe('RequirementReminderMailService, more cases (T-1768)', () => {
  const caller = {
    id: 'u1',
    role: 'RECRUITER' as const,
    reportsToId: null,
    agencyId: 'a1',
  };
  type Assignee = { id: string; archivedAt?: Date | null };
  const row = (
    assignees: Assignee[],
    manager: { archivedAt: Date | null } = { archivedAt: null },
  ) => ({
    id: 'r1',
    code: 7,
    title: 'Telecaller',
    openings: 2,
    client: {
      name: 'Deepa Traders',
      manager: { email: 'mgr@example.test', ...manager },
    },
    assignments: assignees.map((a) => ({
      user: {
        id: a.id,
        name: `Deepa ${a.id}`,
        email: `${a.id}@example.test`,
        archivedAt: a.archivedAt ?? null,
      },
    })),
  });
  const make = (
    found: unknown,
    send: () => Promise<unknown> = () => Promise.resolve({ messageId: 'm1' }),
  ) => {
    const create = vi.fn((_args: { data: Record<string, unknown> }) =>
      Promise.resolve({}),
    );
    const findFirst = vi.fn().mockResolvedValue(found);
    const mailSend = vi.fn((_m: unknown) => send());
    const svc = new RequirementReminderMailService(
      {
        requirement: { findFirst },
        requirementReminderEmail: { create },
      } as unknown as PrismaService,
      { isSetUp: () => true, send: mailSend } as unknown as MailService,
    );
    return { svc, create, mailSend, findFirst };
  };
  const sent = (mailSend: { mock: { calls: unknown[][] } }) =>
    mailSend.mock.calls[0]![0] as {
      to: string;
      cc?: string[];
      subject: string;
    };

  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('looks the requirement up with the scope and without archived ones', async () => {
    const { svc, findFirst } = make(null);
    await expect(svc.send(caller, 'r1')).rejects.toThrow(
      'This requirement was not found.',
    );
    expect(findFirst).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: {
          AND: [{ id: 'r1' }, requirementScope(caller), { archivedAt: null }],
        },
      }),
    );
  });

  it('mail not set up is a 409 before the requirement is read', async () => {
    const findFirst = vi.fn();
    const svc = new RequirementReminderMailService(
      { requirement: { findFirst } } as unknown as PrismaService,
      { isSetUp: () => false, send: vi.fn() } as unknown as MailService,
    );
    await expect(svc.send(caller, 'r1')).rejects.toThrow(ConflictException);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('an archived assignee is left out of To; if that leaves nobody it is the 409 NOBODY', async () => {
    const withArchived = make(
      row([{ id: 'u1' }, { id: 'u2', archivedAt: new Date() }, { id: 'u3' }]),
    );
    await withArchived.svc.send(caller, 'r1');
    expect(sent(withArchived.mailSend).to).toBe('u3@example.test');

    const onlyArchived = make(
      row([{ id: 'u1' }, { id: 'u2', archivedAt: new Date() }]),
    );
    await expect(onlyArchived.svc.send(caller, 'r1')).rejects.toThrow(
      'Nobody else is assigned to this requirement.',
    );
    expect(onlyArchived.mailSend).not.toHaveBeenCalled();
    expect(onlyArchived.create).not.toHaveBeenCalled();
  });

  it('an archived Manager is left out of CC; an active one is in it', async () => {
    const archived = make(
      row([{ id: 'u1' }, { id: 'u2' }], { archivedAt: new Date() }),
    );
    await expect(archived.svc.send(caller, 'r1')).resolves.toEqual({
      recipients: 1,
    });
    expect(sent(archived.mailSend).cc ?? []).toEqual([]);

    const active = make(row([{ id: 'u1' }, { id: 'u2' }]));
    await active.svc.send(caller, 'r1');
    expect(sent(active.mailSend).cc).toEqual(['mgr@example.test']);
  });

  it('recipients are the To addresses plus the CC addresses', async () => {
    const { svc } = make(row([{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }]));
    await expect(svc.send(caller, 'r1')).resolves.toEqual({ recipients: 3 });
  });

  it('the SENT row carries the To, CC and subject sent and the provider id; no id is stored as null', async () => {
    const withId = make(row([{ id: 'u1' }, { id: 'u2' }]));
    await withId.svc.send(caller, 'r1');
    expect(withId.create.mock.calls[0]![0].data).toEqual({
      requirementId: 'r1',
      sentById: 'u1',
      toEmails: 'u2@example.test',
      ccEmails: 'mgr@example.test',
      subject: 'Reminder: Telecaller at Deepa Traders (REQ-0007)',
      status: 'SENT',
      error: null,
      providerMessageId: 'm1',
    });

    for (const reply of [{}, { messageId: null }, undefined]) {
      const none = make(row([{ id: 'u1' }, { id: 'u2' }]), () =>
        Promise.resolve(reply),
      );
      await expect(none.svc.send(caller, 'r1')).resolves.toEqual({
        recipients: 2,
      });
      expect(none.create.mock.calls[0]![0].data).toMatchObject({
        status: 'SENT',
        providerMessageId: null,
      });
    }
  });

  it('a relay failure that is not a MailSendError is logged as unknown, a FAILED row is written and the answer is 502', async () => {
    const { svc, create } = make(row([{ id: 'u1' }, { id: 'u2' }]), () =>
      Promise.reject(new Error('socket hang up')),
    );
    await expect(svc.send(caller, 'r1')).rejects.toThrow(BadGatewayException);
    expect(warn).toHaveBeenCalledWith(
      'Requirement reminder email failed: unknown error',
    );
    expect(create.mock.calls[0]![0].data).toMatchObject({
      status: 'FAILED',
      error: MAIL_SEND_FAILED,
      providerMessageId: null,
    });
    // The raw relay text is never stored.
    expect(JSON.stringify(create.mock.calls[0]![0].data)).not.toContain(
      'socket hang up',
    );
  });

  it('a ConflictException from the mail service is rethrown as it is and no attempt row is written (mail went off between the two checks)', async () => {
    const conflict = new ConflictException('mail off');
    const { svc, create } = make(row([{ id: 'u1' }, { id: 'u2' }]), () =>
      Promise.reject(conflict),
    );
    const err: unknown = await svc.send(caller, 'r1').catch((e: unknown) => e);
    expect(err).toBe(conflict);
    expect(create).not.toHaveBeenCalled();
  });

  it('a history row that cannot be written is logged and the send still succeeds', async () => {
    const { svc, create } = make(row([{ id: 'u1' }, { id: 'u2' }]));
    create.mockRejectedValueOnce(new Error('db down'));
    await expect(svc.send(caller, 'r1')).resolves.toEqual({ recipients: 2 });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Requirement reminder send history not saved'),
    );
  });

  it('a history row that cannot be written on a FAILED attempt does not hide the 502', async () => {
    const { svc, create } = make(row([{ id: 'u1' }, { id: 'u2' }]), () =>
      Promise.reject(new MailSendError('refused')),
    );
    create.mockRejectedValueOnce(new Error('db down'));
    await expect(svc.send(caller, 'r1')).rejects.toThrow(BadGatewayException);
  });

  it('a caller missing from the assignee list is a 403 with the sentence and nothing is sent', async () => {
    const { svc, mailSend } = make(row([{ id: 'u2' }, { id: 'u3' }]));
    await expect(svc.send(caller, 'r1')).rejects.toThrow(
      'Only the people assigned to this requirement now can send the reminder.',
    );
    expect(mailSend).not.toHaveBeenCalled();
  });
});

describe('RequirementReminderMailService, recipients edge cases (T-1768)', () => {
  const caller = {
    id: 'u1',
    role: 'RECRUITER' as const,
    reportsToId: null,
    agencyId: 'a1',
  };
  const assignee = (id: string) => ({
    user: {
      id,
      name: `Deepa ${id}`,
      email: `${id}@example.test`,
      archivedAt: null,
    },
  });
  const row = (ids: string[], managerArchived: Date | null = null) => ({
    id: 'r1',
    code: 7,
    title: 'Telecaller',
    openings: 2,
    client: {
      name: 'Deepa Traders',
      manager: { email: 'mgr@example.test', archivedAt: managerArchived },
    },
    assignments: ids.map(assignee),
  });
  const make = (found: unknown) => {
    const create = vi.fn((_args: { data: Record<string, unknown> }) =>
      Promise.resolve({}),
    );
    const mailSend = vi.fn((_m: unknown) =>
      Promise.resolve({ messageId: 'm1' }),
    );
    const svc = new RequirementReminderMailService(
      {
        requirement: { findFirst: vi.fn().mockResolvedValue(found) },
        requirementReminderEmail: { create },
      } as unknown as PrismaService,
      { isSetUp: () => true, send: mailSend } as unknown as MailService,
    );
    return { svc, create, mailSend };
  };

  it('a Manager who is also an assignee is in To only: no CC, and recipients counts To once', async () => {
    // The assignee "mgr" has the same address as the client Manager.
    const { svc, create, mailSend } = make(row(['u1', 'mgr']));
    await expect(svc.send(caller, 'r1')).resolves.toEqual({ recipients: 1 });
    expect(mailSend).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'mgr@example.test', cc: [] }),
    );
    expect(create.mock.calls[0]![0].data).toMatchObject({
      toEmails: 'mgr@example.test',
      ccEmails: '',
      status: 'SENT',
    });
  });

  it('one other assignee and an archived Manager: recipients 1, empty CC stored as an empty string', async () => {
    const { svc, create, mailSend } = make(row(['u1', 'u2'], new Date()));
    await expect(svc.send(caller, 'r1')).resolves.toEqual({ recipients: 1 });
    expect(mailSend).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'u2@example.test', cc: [] }),
    );
    expect(create.mock.calls[0]![0].data).toMatchObject({ ccEmails: '' });
  });

  it('a message with no cc key counts recipients from To alone and stores an empty ccEmails', async () => {
    vi.mocked(requirementReminderMail).mockReturnValueOnce({
      to: 'a@example.test',
      subject: 'Reminder',
      text: 'Hello',
    });
    const { svc, create } = make(row(['u1', 'u2']));
    await expect(svc.send(caller, 'r1')).resolves.toEqual({ recipients: 1 });
    expect(create.mock.calls[0]![0].data).toMatchObject({
      toEmails: 'a@example.test',
      ccEmails: '',
      subject: 'Reminder',
    });
  });
});
