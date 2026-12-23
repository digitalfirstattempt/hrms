import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { JoiningConfirmationService } from './joining-confirmation.service.js';
import {
  MAIL_SEND_FAILED,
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
  notFound?: boolean;
  lookupError?: Error;
  candidateVendor?: {
    contactEmail: string | null;
    recruiter?: Person | null;
  } | null;
  vendorEmail?: string;
  sendError?: Error;
  recordError?: Error;
  hideClient?: boolean;
  vendorId?: string;
  team?: string[];
  covering?: string[];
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
      findUnique: vi.fn().mockImplementation(() => {
        if (opts.lookupError) return Promise.reject(opts.lookupError);
        if (opts.notFound) return Promise.resolve(null);
        return Promise.resolve({
          owner: { email: 'rec@x.test', ...owner },
          joining: null,
          candidate: {
            name: 'Deepa',
            vendorId: opts.vendorId ?? null,
            vendor:
              opts.candidateVendor !== undefined
                ? opts.candidateVendor
                : opts.vendorEmail
                  ? { contactEmail: opts.vendorEmail }
                  : null,
          },
          requirement: {
            assignments: (opts.team ?? []).map((userId) => ({ userId })),
            covers: (opts.covering ?? []).map((toUserId) => ({ toUserId })),
            title: 'Dev',
            showClientName: !opts.hideClient,
            client: { name: 'Acme', manager: clientManager },
          },
        });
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

  it.each([
    ['put on the job: not on it', [], [], 'clientmgr@x.test'],
    ['put on the job: put on it', ['tl'], [], 'tl@x.test'],
    ['put on the job: a temporary cover', ['tl'], ['tl'], 'clientmgr@x.test'],
  ])(
    'CCs the Team Lead above on a vendor’s candidate only when they are %s (T-2486a)',
    async (_label, team, covering, cc) => {
      const tl = { id: 'tl', role: 'TL', email: 'tl@x.test', archivedAt: null };
      const { svc, sent } = setup({ reportsTo: tl }, clientManager, {
        vendorId: 'v1',
        team,
        covering,
      });
      await svc.send('s1');
      expect(sent[0]?.cc).toEqual([cc]);
    },
  );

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

  it('never names a hidden client in a mail the vendor gets (T-2507)', async () => {
    const { svc, sent } = setup({ reportsTo: null }, clientManager, {
      vendorEmail: 'vendor@x.test',
      hideClient: true,
    });
    await svc.send('s1');
    expect(sent[0]?.subject).toBe(
      'Joining confirmed: Deepa at Confidential Client',
    );
    expect(sent[0]?.text).not.toContain('Acme');
  });

  it('keeps the name for staff when no vendor gets the mail', async () => {
    const { svc, sent } = setup({ reportsTo: null }, clientManager, {
      hideClient: true,
    });
    await svc.send('s1');
    expect(sent[0]?.subject).toBe('Joining confirmed: Deepa at Acme');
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

describe('JoiningConfirmationService To list', () => {
  const boss: Person = { email: 'boss@x.test', archivedAt: null };

  it("adds the vendor's mapped recruiter, once (T-2045)", async () => {
    const { svc, sent } = setup({ reportsTo: boss }, clientManager, {
      candidateVendor: {
        contactEmail: 'vendor@x.test',
        recruiter: { email: 'mapped@x.test', archivedAt: null },
      },
    });
    await svc.send('s1');
    expect(sent[0]?.to).toBe('rec@x.test, mapped@x.test, vendor@x.test');
  });

  it('mails the owner once when the owner is the mapped recruiter, and skips an archived mapped recruiter', async () => {
    const same = setup({ reportsTo: boss }, clientManager, {
      candidateVendor: {
        contactEmail: 'vendor@x.test',
        recruiter: { email: 'rec@x.test', archivedAt: null },
      },
    });
    await same.svc.send('s1');
    expect(same.sent[0]?.to).toBe('rec@x.test, vendor@x.test');
    const gone = setup({ reportsTo: boss }, clientManager, {
      candidateVendor: {
        contactEmail: 'vendor@x.test',
        recruiter: { email: 'mapped@x.test', archivedAt: new Date() },
      },
    });
    await gone.svc.send('s1');
    expect(gone.sent[0]?.to).toBe('rec@x.test, vendor@x.test');
  });

  it('mails only the recruiter when the vendor has no contact email', async () => {
    const { svc, sent } = setup({ reportsTo: boss }, clientManager, {
      candidateVendor: { contactEmail: null },
    });
    await svc.send('s1');
    expect(sent[0]?.to).toBe('rec@x.test');
  });

  it('mails only the recruiter for a candidate with no vendor (not vendor-sourced)', async () => {
    const { svc, sent } = setup({ reportsTo: boss }, clientManager, {
      candidateVendor: null,
    });
    await svc.send('s1');
    expect(sent[0]?.to).toBe('rec@x.test');
  });
});

describe('JoiningConfirmationService early exits', () => {
  const boss: Person = { email: 'boss@x.test', archivedAt: null };

  it('logs and writes no row or mail when the submission is not found', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { svc, sent, rows } = setup({ reportsTo: boss }, clientManager, {
      notFound: true,
    });
    await svc.send('gone');
    expect(sent).toHaveLength(0);
    expect(rows).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('not found'));
    warn.mockRestore();
  });

  it('records a FAILED row when the lookup throws before the send', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { svc, sent, rows } = setup({ reportsTo: boss }, clientManager, {
      lookupError: new Error('db blip'),
    });
    await expect(svc.send('s1')).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
    expect(rows).toEqual([
      expect.objectContaining({
        submissionId: 's1',
        status: 'FAILED',
        toEmails: '',
        error: MAIL_SEND_FAILED,
      }),
    ]);
    // The reason is in the server log only (T-2398a).
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db blip'));
    warn.mockRestore();
  });

  it('does nothing, and queries nothing, when mail is not set up', async () => {
    const findUnique = vi.fn();
    const svc = new JoiningConfirmationService(
      { submission: { findUnique } } as unknown as PrismaService,
      { isSetUp: () => false } as unknown as MailService,
    );
    await svc.send('s1');
    expect(findUnique).not.toHaveBeenCalled();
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

  it('records a FAILED row with the plain sentence, logs the reason and does not throw on a refused send', async () => {
    const warn = quiet();
    const { svc, rows } = setup({ reportsTo: boss }, clientManager, {
      sendError: new MailSendError('relay said no'),
    });
    await expect(svc.send('s1')).resolves.toBeUndefined();
    expect(rows).toEqual([
      expect.objectContaining({ status: 'FAILED', error: MAIL_SEND_FAILED }),
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('relay said no'));
    warn.mockRestore();
  });

  it('never stores the relay host, port or driver text (T-2398a)', async () => {
    const warn = quiet();
    const { svc, rows } = setup({ reportsTo: boss }, clientManager, {
      sendError: new MailSendError('connect ECONNREFUSED smtp.example.com:587'),
    });
    await svc.send('s1');
    const error = rows[0]?.error;
    expect(error).toBe(MAIL_SEND_FAILED);
    expect(error).not.toMatch(/smtp\.example\.com|587|ECONNREFUSED/);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('smtp.example.com:587'),
    );
    warn.mockRestore();
  });

  it('stores the same short sentence for a very long reason', async () => {
    const warn = quiet();
    const { svc, rows } = setup({ reportsTo: boss }, clientManager, {
      sendError: new MailSendError('x'.repeat(900)),
    });
    await svc.send('s1');
    expect(rows[0]?.error).toBe(MAIL_SEND_FAILED);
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
