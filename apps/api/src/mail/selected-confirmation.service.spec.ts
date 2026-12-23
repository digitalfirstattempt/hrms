import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  MailSendError,
  type MailMessage,
  type MailService,
} from './mail.service.js';
import { SelectedConfirmationService } from './selected-confirmation.service.js';

type Person = { email: string; archivedAt: Date | null };
type Change = { fromStage: string | null; toStage: string };

type Opts = {
  hideClient?: boolean;
  setUp?: boolean;
  reportsTo?: Person | null;
  clientManager?: Person;
  vendorId?: string;
  team?: string[];
  covering?: string[];
  vendor?: { contactEmail: string | null; recruiter: Person | null } | null;
  latest?: Change | null;
  entries?: number;
  notFound?: boolean;
  lookupError?: Error;
  sendError?: Error;
};

const boss: Person = { email: 'boss@x.test', archivedAt: null };
const clientMgr: Person = { email: 'clientmgr@x.test', archivedAt: null };
const toSelected: Change = {
  fromStage: 'INTERVIEW_COMPLETED',
  toStage: 'SELECTED',
};

function setup(opts: Opts = {}) {
  const sent: MailMessage[] = [];
  const prisma = {
    submissionStageChange: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          opts.latest === undefined ? toSelected : opts.latest,
        ),
      count: vi.fn().mockResolvedValue(opts.entries ?? 1),
    },
    submission: {
      findUnique: vi.fn().mockImplementation(() => {
        if (opts.lookupError) return Promise.reject(opts.lookupError);
        if (opts.notFound) return Promise.resolve(null);
        return Promise.resolve({
          owner: {
            email: 'rec@x.test',
            reportsTo: opts.reportsTo === undefined ? boss : opts.reportsTo,
          },
          candidate: {
            name: 'Deepa',
            vendorId: opts.vendorId ?? null,
            vendor: opts.vendor ?? null,
          },
          requirement: {
            assignments: (opts.team ?? []).map((userId) => ({ userId })),
            covers: (opts.covering ?? []).map((toUserId) => ({ toUserId })),
            title: 'Dev',
            showClientName: !opts.hideClient,
            client: { name: 'Acme', manager: opts.clientManager ?? clientMgr },
          },
        });
      }),
    },
  };
  const send = vi.fn().mockImplementation((m: MailMessage) => {
    if (opts.sendError) return Promise.reject(opts.sendError);
    sent.push(m);
    return Promise.resolve({ messageId: '<id@x>' });
  });
  const mail = {
    isSetUp: () => opts.setUp ?? true,
    send,
  } as unknown as MailService;
  return {
    svc: new SelectedConfirmationService(
      prisma as unknown as PrismaService,
      mail,
    ),
    prisma,
    send,
    sent,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('SelectedConfirmationService recipients (T-2364)', () => {
  it.each([
    ['put on the job: not on it', [], [], 'clientmgr@x.test'],
    ['put on the job: put on it', ['tl'], [], 'tl@x.test'],
    ['put on the job: a temporary cover', ['tl'], ['tl'], 'clientmgr@x.test'],
  ])(
    'CCs the Team Lead above on a vendor’s candidate only when they are %s (T-2486a)',
    async (_label, team, covering, cc) => {
      const tl = { id: 'tl', role: 'TL', email: 'tl@x.test', archivedAt: null };
      const { svc, sent } = setup({
        reportsTo: tl,
        vendorId: 'v1',
        team,
        covering,
      });
      await svc.send('s1');
      expect(sent[0]?.cc).toEqual([cc]);
    },
  );

  it('mails a staff candidate to the recruiter only, reporting manager in CC', async () => {
    const { svc, sent } = setup();
    await svc.send('s1');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('rec@x.test');
    expect(sent[0]?.cc).toEqual(['boss@x.test']);
    expect(sent[0]?.subject).toBe('Selected: Deepa at Acme');
  });

  it("mails a vendor candidate to the recruiter, the vendor's mapped recruiter and the vendor, manager in CC", async () => {
    const { svc, sent } = setup({
      vendor: {
        contactEmail: 'vendor@x.test',
        recruiter: { email: 'mapped@x.test', archivedAt: null },
      },
    });
    await svc.send('s1');
    expect(sent[0]?.to).toBe('rec@x.test, mapped@x.test, vendor@x.test');
    expect(sent[0]?.cc).toEqual(['boss@x.test']);
  });

  it('never names a hidden client in a mail the vendor gets (T-2507)', async () => {
    const { svc, sent } = setup({
      hideClient: true,
      vendor: { contactEmail: 'vendor@x.test', recruiter: null },
    });
    await svc.send('s1');
    expect(sent[0]?.subject).toBe('Selected: Deepa at Confidential Client');
    expect(sent[0]?.text).not.toContain('Acme');
  });

  it('skips an archived mapped recruiter and a vendor with no contact email', async () => {
    const { svc, sent } = setup({
      vendor: {
        contactEmail: null,
        recruiter: { email: 'mapped@x.test', archivedAt: new Date() },
      },
    });
    await svc.send('s1');
    expect(sent[0]?.to).toBe('rec@x.test');
  });

  it('falls back to the client Manager with no reporting manager', async () => {
    const { svc, sent } = setup({ reportsTo: null });
    await svc.send('s1');
    expect(sent[0]?.cc).toEqual(['clientmgr@x.test']);
  });

  it('falls back to the client Manager when the reporting manager is archived', async () => {
    const { svc, sent } = setup({
      reportsTo: { email: 'boss@x.test', archivedAt: new Date() },
    });
    await svc.send('s1');
    expect(sent[0]?.cc).toEqual(['clientmgr@x.test']);
  });

  it('has no CC when the fallback client Manager is archived too', async () => {
    const { svc, sent } = setup({
      reportsTo: null,
      clientManager: { email: 'clientmgr@x.test', archivedAt: new Date() },
    });
    await svc.send('s1');
    expect(sent[0]?.cc).toEqual([]);
  });

  it('reads the submission by id with the fields it needs', async () => {
    const { svc, prisma } = setup();
    await svc.send('s1');
    expect(prisma.submission.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's1' } }),
    );
  });
});

describe('SelectedConfirmationService once only (T-2364, D-22364)', () => {
  it('checks the latest stage change and counts the entries into Selected', async () => {
    const { svc, prisma } = setup();
    await svc.send('s1');
    expect(prisma.submissionStageChange.findFirst).toHaveBeenCalledWith({
      where: { submissionId: 's1' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { fromStage: true, toStage: true },
    });
    expect(prisma.submissionStageChange.count).toHaveBeenCalledWith({
      where: {
        submissionId: 's1',
        toStage: 'SELECTED',
        OR: [{ fromStage: null }, { fromStage: { not: 'SELECTED' } }],
      },
    });
  });

  it('sends nothing on a repeat move into Selected', async () => {
    const { svc, send } = setup({ entries: 2 });
    await svc.send('s1');
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing on a status change within Selected', async () => {
    const { svc, send } = setup({
      latest: { fromStage: 'SELECTED', toStage: 'SELECTED' },
    });
    await svc.send('s1');
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['INTERVIEW_COMPLETED', 'JOINED', 'DROPPED', 'SCREENING'])(
    'sends nothing when the latest move is to %s',
    async (toStage) => {
      const { svc, send } = setup({
        latest: { fromStage: 'SELECTED', toStage },
      });
      await svc.send('s1');
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('sends nothing with no stage log', async () => {
    const { svc, send, prisma } = setup({ latest: null });
    await svc.send('s1');
    expect(send).not.toHaveBeenCalled();
    expect(prisma.submission.findUnique).not.toHaveBeenCalled();
  });

  it('sends when the submission was created at another stage and moved in once', async () => {
    const { svc, send } = setup({
      latest: { fromStage: 'SCREENING', toStage: 'SELECTED' },
      entries: 1,
    });
    await svc.send('s1');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('SelectedConfirmationService best effort (T-2364)', () => {
  it('reads and sends nothing when mail is not set up', async () => {
    const { svc, send, prisma } = setup({ setUp: false });
    await svc.send('s1');
    expect(send).not.toHaveBeenCalled();
    expect(prisma.submissionStageChange.findFirst).not.toHaveBeenCalled();
  });

  it('logs a refused send and does not throw', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { svc } = setup({ sendError: new MailSendError('SMTP said no') });
    await expect(svc.send('s1')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('Selected email failed: SMTP said no');
  });

  it('logs a lookup error and does not throw', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { svc, send } = setup({ lookupError: new Error('db down') });
    await expect(svc.send('s1')).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('Selected email failed: Error: db down');
  });

  it('logs a missing submission and sends nothing', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { svc, send } = setup({ notFound: true });
    await svc.send('s1');
    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'Selected email skipped: submission s1 not found',
    );
  });
});
