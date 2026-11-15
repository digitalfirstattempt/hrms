import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { JoiningConfirmationService } from './joining-confirmation.service.js';
import {
  MailSendError,
  type MailMessage,
  type MailService,
} from './mail.service.js';

type Person = { email: string; archivedAt: Date | null };

type Row = {
  submissionId: string;
  toEmails: string;
  ccEmails: string;
  status: string;
  error: string | null;
  providerMessageId: string | null;
};
type Opts = {
  vendorEmail?: string;
  sendError?: Error;
  recordError?: Error;
};

function setup(
  owner: { reportsTo: Person | null },
  clientManager: Person,
  opts: Opts = {},
) {
  const rows: Row[] = [];
  const sent: MailMessage[] = [];
  const prisma = {
    submission: {
      findUnique: vi.fn().mockResolvedValue({
        owner: { email: 'rec@x.test', ...owner },
        joining: null,
        candidate: {
          name: 'Deepa',
          vendor: opts.vendorEmail ? { contactEmail: opts.vendorEmail } : null,
        },
        requirement: {
          title: 'Dev',
          client: { name: 'Acme', manager: clientManager },
        },
      }),
    },
    joiningEmail: {
      create: vi.fn().mockImplementation(({ data }: { data: Row }) => {
        if (opts.recordError) return Promise.reject(opts.recordError);
        rows.push(data);
        return Promise.resolve(data);
      }),
    },
  } as unknown as PrismaService;
  const mail = {
    isSetUp: () => true,
    send: (m: MailMessage) => {
      if (opts.sendError) return Promise.reject(opts.sendError);
      sent.push(m);
      return Promise.resolve({ messageId: '<id@x>' });
    },
  } as unknown as MailService;
  return { svc: new JoiningConfirmationService(prisma, mail), sent, rows };
}

const clientManager: Person = { email: 'clientmgr@x.test', archivedAt: null };

describe('JoiningConfirmationService CC', () => {
  it('CCs the reporting manager, not the client Manager', async () => {
    const { svc, sent } = setup(
      { reportsTo: { email: 'boss@x.test', archivedAt: null } },
      clientManager,
    );
    await svc.send('s1');
    expect(sent[0]?.cc).toEqual(['boss@x.test']);
  });

  it('falls back to the client Manager with no reporting manager', async () => {
    const { svc, sent } = setup({ reportsTo: null }, clientManager);
    await svc.send('s1');
    expect(sent[0]?.cc).toEqual(['clientmgr@x.test']);
  });

  it('falls back when the reporting manager is archived', async () => {
    const { svc, sent } = setup(
      { reportsTo: { email: 'boss@x.test', archivedAt: new Date() } },
      clientManager,
    );
    await svc.send('s1');
    expect(sent[0]?.cc).toEqual(['clientmgr@x.test']);
  });

  it('mails only the recruiter, reporting manager in CC, with no vendor', async () => {
    const { svc, sent } = setup(
      { reportsTo: { email: 'boss@x.test', archivedAt: null } },
      clientManager,
    );
    await svc.send('s1');
    expect(sent[0]?.to).toBe('rec@x.test');
    expect(sent[0]?.cc).toEqual(['boss@x.test']);
  });

  it('mails recruiter and vendor, reporting manager in CC', async () => {
    const { svc, sent } = setup(
      { reportsTo: { email: 'boss@x.test', archivedAt: null } },
      clientManager,
      { vendorEmail: 'vendor@x.test' },
    );
    await svc.send('s1');
    expect(sent[0]?.to).toBe('rec@x.test, vendor@x.test');
    expect(sent[0]?.cc).toEqual(['boss@x.test']);
  });
});

describe('JoiningConfirmationService send history', () => {
  const boss: Person = { email: 'boss@x.test', archivedAt: null };
  const quiet = () =>
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

  it('records a SENT row with the addresses and message id', async () => {
    const { svc, rows } = setup({ reportsTo: boss }, clientManager);
    await svc.send('s1');
    expect(rows).toEqual([
      expect.objectContaining({
        submissionId: 's1',
        toEmails: 'rec@x.test',
        ccEmails: 'boss@x.test',
        status: 'SENT',
        error: null,
        providerMessageId: '<id@x>',
      }),
    ]);
  });

  it('records a FAILED row, logs it and does not throw on a refused send', async () => {
    const warn = quiet();
    const { svc, rows } = setup({ reportsTo: boss }, clientManager, {
      sendError: new MailSendError('relay said no'),
    });
    await expect(svc.send('s1')).resolves.toBeUndefined();
    expect(rows).toEqual([
      expect.objectContaining({ status: 'FAILED', error: 'relay said no' }),
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('relay said no'));
    warn.mockRestore();
  });

  it('cuts a long failure reason short', async () => {
    const warn = quiet();
    const { svc, rows } = setup({ reportsTo: boss }, clientManager, {
      sendError: new MailSendError('x'.repeat(900)),
    });
    await svc.send('s1');
    expect(rows[0]?.error).toHaveLength(500);
    warn.mockRestore();
  });

  it('logs and does not throw when the history row cannot be written', async () => {
    const warn = quiet();
    const { svc } = setup({ reportsTo: boss }, clientManager, {
      recordError: new Error('db down'),
    });
    await expect(svc.send('s1')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('send history not saved'),
    );
    warn.mockRestore();
  });
});
