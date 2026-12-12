import { BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import {
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  MailSendError,
  type MailService,
} from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ReportBuilderService } from '../reports/report-builder.service.js';
import type { ReportsService } from '../reports/reports.service.js';
import {
  INTERRUPTED,
  NO_RECIPIENT,
  SAVED_REPORT_GONE,
  UNKNOWN,
  staffRunError,
} from './run-error.js';
import { ScheduledReportRunner, TICK_MS } from './scheduled-report-runner.js';
import { builderRecipientRoles } from '../reports/builder-recipients.js';

vi.mock('../reports/builder-recipients.js', () => ({
  builderRecipientRoles: vi.fn(),
}));

const RAW = 'connect ECONNREFUSED smtp.example.com:587';
const NOW = new Date('2026-11-25T06:00:00Z');

/** A weekly Recruiter performance schedule, due Monday 09:00 India, owned by the Owner, one live recipient. */
const schedule = {
  id: 's1',
  kind: 'RECRUITER',
  builderReport: null,
  statusFilter: null,
  frequency: 'WEEKLY',
  weekday: 1,
  dayOfMonth: null,
  sendMinute: 540,
  activeFrom: new Date('2026-01-01T00:00:00Z'),
  owner: { id: 'u1', role: 'BOSS', reportsToId: null, agencyId: 'agency-1' },
  recipients: [
    { user: { email: 'deepa@example.test', archivedAt: null, role: 'BOSS' } },
  ],
};

function setup(send: () => Promise<unknown>, exportError?: Error) {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    scheduledReport: { findMany: vi.fn().mockResolvedValue([schedule]) },
    scheduledReportRun: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      updateMany,
    },
  } as unknown as PrismaService;
  const reports = {
    export: vi.fn(() =>
      exportError
        ? Promise.reject(exportError)
        : Promise.resolve({ fileName: 'r.csv', csv: 'a\n1', rowCount: 1 }),
    ),
  } as unknown as ReportsService;
  const mail = { send: vi.fn(send) } as unknown as MailService;
  const branding = {
    wording: vi.fn().mockResolvedValue({
      agencyName: 'Deepa Agency',
      subject: '{{reportTitle}}',
      body: '{{rowCount}}',
    }),
  } as unknown as AgencyBrandingService;
  const runner = new ScheduledReportRunner(
    prisma,
    reports,
    mail,
    branding,
    {} as unknown as ReportBuilderService,
  );
  /** The outcome written to the claimed run (the second updateMany: the first closes stale runs). */
  const outcome = () => {
    const call = updateMany.mock.calls.find(
      (c) => (c[0] as { where: { scheduleId?: string } }).where.scheduleId,
    );
    if (!call) throw new Error('No run outcome was written.');
    return (call[0] as { data: { status: string; error: string | null } }).data;
  };
  return { runner, outcome, updateMany };
}

afterEach(() => vi.restoreAllMocks());

describe('ScheduledReportRunner failed run error (T-811, T-2398a)', () => {
  it('stores MAIL_SEND_FAILED for a refused relay and logs the raw reason only', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { runner, outcome } = setup(() =>
      Promise.reject(new MailSendError(RAW)),
    );
    await expect(runner.runDue(NOW)).resolves.toBe(1);
    expect(outcome()).toMatchObject({
      status: 'FAILED',
      error: MAIL_SEND_FAILED,
      rowCount: null,
      recipientCount: null,
    });
    expect(outcome().error).not.toMatch(/smtp\.example\.com|587|ECONNREFUSED/);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(RAW));
  });

  it('stores a Nest exception sentence as it is (mail not set up)', async () => {
    const { runner, outcome } = setup(() =>
      Promise.reject(new ConflictException(MAIL_NOT_SET_UP)),
    );
    await runner.runDue(NOW);
    expect(outcome()).toMatchObject({
      status: 'FAILED',
      error: MAIL_NOT_SET_UP,
    });
  });

  it('stores the row cap sentence of the export as it is', async () => {
    const cap =
      'This report has 1200 rows and an export holds at most 1000. Search or pick a status to narrow it, then export again.';
    const { runner, outcome } = setup(
      () => Promise.resolve({}),
      new BadRequestException(cap),
    );
    await runner.runDue(NOW);
    expect(outcome().error).toBe(cap);
  });

  it('stores UNKNOWN and logs anything else', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { runner, outcome } = setup(() =>
      Promise.reject(new TypeError('boom')),
    );
    await runner.runDue(NOW);
    expect(outcome().error).toBe(UNKNOWN);
    // Only the error name is logged: a database error's message holds query arguments.
    expect(error).toHaveBeenCalledWith('A scheduled report failed: TypeError');
    expect(error).not.toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  it('stores SENT with no error when the mail goes', async () => {
    const { runner, outcome } = setup(() =>
      Promise.resolve({ messageId: 'x' }),
    );
    await runner.runDue(NOW);
    expect(outcome()).toEqual({
      status: 'SENT',
      error: null,
      rowCount: 1,
      recipientCount: 1,
    });
  });
});

describe('staffRunError (T-2398a, D-22398aa)', () => {
  it('keeps null', () => {
    expect(staffRunError(null)).toBeNull();
  });

  it.each([
    NO_RECIPIENT,
    INTERRUPTED,
    SAVED_REPORT_GONE,
    UNKNOWN,
    MAIL_NOT_SET_UP,
    MAIL_SEND_FAILED,
    'You do not have permission to do this.',
    'This report has no status filter.',
    'This report has no cost centre filter.',
    'This dataset has no filter.',
    'You cannot use one of the columns you chose.',
    'One of the columns you chose is not in this dataset.',
    'The from date must be on or before the to date.',
    'This report has 1200 rows and an export holds at most 1000. Search or pick a status to narrow it, then export again.',
    'This report has 6000 rows and a download holds at most 5000. Narrow the dates or filters, then download again.',
    'Choose a window of at most 366 days.',
    'Choose a valid status.',
  ])('shows the known sentence %s as stored', (sentence) => {
    expect(staffRunError(sentence)).toBe(sentence);
  });

  it.each([
    RAW,
    'Invalid login: 535 5.7.8 Username and Password not accepted',
    'getaddrinfo ENOTFOUND smtp.example.com',
    'The mail server did not answer within 15 seconds.',
    '',
    'Choose a valid status. smtp.example.com:587',
  ])('shows an old raw relay reason %s as MAIL_SEND_FAILED', (raw) => {
    expect(staffRunError(raw)).toBe(MAIL_SEND_FAILED);
  });
});

type ScheduleRow = Omit<
  typeof schedule,
  'builderReport' | 'kind' | 'recipients'
> & {
  recipients: {
    user: { email: string; archivedAt: Date | null; role: string };
  }[];
  kind: string | null;
  builderReport: {
    name: string;
    dataset: string;
    columns: string[];
    q: string | null;
    filter: string | null;
    archivedAt: Date | null;
  } | null;
};

const STALE_MS = 10 * 60_000;
/** Monday 09:00 India before NOW; the run window is 16 to 22 November. */
const DUE = new Date('2026-11-23T03:30:00Z');

const savedReport = {
  name: 'Pipeline',
  dataset: 'CANDIDATES',
  columns: ['name', 'stage'],
  q: null,
  filter: null,
  archivedAt: null,
};

function rig(
  schedules: ScheduleRow[],
  opts: { claim?: number; builderCsv?: () => Promise<unknown> } = {},
) {
  const findMany = vi.fn().mockResolvedValue(schedules);
  const createMany = vi.fn().mockResolvedValue({ count: opts.claim ?? 1 });
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    scheduledReport: { findMany },
    scheduledReportRun: { createMany, updateMany },
  } as unknown as PrismaService;
  const exportFn = vi
    .fn()
    .mockResolvedValue({ fileName: 'r.csv', csv: 'a\n1', rowCount: 1 });
  const csv = vi.fn<(...args: unknown[]) => Promise<unknown>>(
    opts.builderCsv ??
      (() =>
        Promise.resolve({ fileName: 'b.csv', csv: 'x\n1\n2', rowCount: 2 })),
  );
  const send = vi.fn().mockResolvedValue({});
  const wording = vi.fn().mockResolvedValue({
    agencyName: 'Deepa Agency',
    subject: '{{reportTitle}}',
    body: '{{rowCount}}',
  });
  const runner = new ScheduledReportRunner(
    prisma,
    { export: exportFn } as unknown as ReportsService,
    { send } as unknown as MailService,
    { wording } as unknown as AgencyBrandingService,
    { csv } as unknown as ReportBuilderService,
  );
  const outcomeCalls = () =>
    updateMany.mock.calls.filter(
      (c) => (c[0] as { where: { scheduleId?: string } }).where.scheduleId,
    );
  return {
    runner,
    findMany,
    createMany,
    updateMany,
    exportFn,
    csv,
    send,
    wording,
    outcomeCalls,
  };
}

const builderSchedule = (over: Partial<ScheduleRow> = {}): ScheduleRow => ({
  ...schedule,
  kind: null,
  builderReport: { ...savedReport },
  ...over,
});

const user = (email: string, role: string, archivedAt: Date | null = null) => ({
  user: { email, archivedAt, role },
});

describe('ScheduledReportRunner.runDue claiming', () => {
  it('reads only live, unpaused schedules of live owners, 100 at a time by id', async () => {
    const { runner, findMany } = rig([]);
    await expect(runner.runDue(NOW)).resolves.toBe(0);
    const arg = findMany.mock.calls[0]?.[0];
    expect(arg.where).toEqual({
      archivedAt: null,
      paused: false,
      owner: { archivedAt: null },
    });
    expect(arg.orderBy).toEqual({ id: 'asc' });
    expect(arg.take).toBe(100);
    expect(arg.cursor).toBeUndefined();
  });

  it('closes PENDING runs older than ten minutes as FAILED, measured from the given time', async () => {
    const { runner, updateMany } = rig([]);
    await runner.runDue(NOW);
    expect(updateMany.mock.calls[0]?.[0]).toEqual({
      where: {
        status: 'PENDING',
        updatedAt: { lt: new Date(NOW.getTime() - STALE_MS) },
      },
      data: { status: 'FAILED', error: INTERRUPTED },
    });
  });

  it('skips a schedule whose latest due time is not after it became active', async () => {
    const { runner, createMany, send } = rig([
      { ...schedule, kind: 'RECRUITER', builderReport: null, activeFrom: NOW },
    ]);
    await expect(runner.runDue(NOW)).resolves.toBe(0);
    expect(createMany).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('skips a schedule that became active exactly at its due time and runs one a millisecond earlier', async () => {
    const exact = rig([{ ...schedule, builderReport: null, activeFrom: DUE }]);
    await expect(exact.runner.runDue(NOW)).resolves.toBe(0);
    expect(exact.createMany).not.toHaveBeenCalled();
    const before = rig([
      {
        ...schedule,
        builderReport: null,
        activeFrom: new Date(DUE.getTime() - 1),
      },
    ]);
    await expect(before.runner.runDue(NOW)).resolves.toBe(1);
  });

  it('claims a run with skipDuplicates and sends only when the claim wins', async () => {
    const won = rig([{ ...schedule, builderReport: null }]);
    await expect(won.runner.runDue(NOW)).resolves.toBe(1);
    expect(won.createMany).toHaveBeenCalledWith({
      data: [{ scheduleId: 's1', dueAt: DUE, status: 'PENDING' }],
      skipDuplicates: true,
    });
    expect(won.send).toHaveBeenCalledTimes(1);

    const lost = rig([{ ...schedule, builderReport: null }], { claim: 0 });
    await expect(lost.runner.runDue(NOW)).resolves.toBe(0);
    expect(lost.send).not.toHaveBeenCalled();
    expect(lost.outcomeCalls()).toHaveLength(0);
  });

  it('writes the outcome only for the PENDING run at that due time', async () => {
    const { runner, outcomeCalls } = rig([
      { ...schedule, builderReport: null },
    ]);
    await runner.runDue(NOW);
    expect(outcomeCalls()[0]?.[0].where).toEqual({
      scheduleId: 's1',
      dueAt: DUE,
      status: 'PENDING',
    });
  });

  it('pages by cursor and stops after a short page', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({
      ...schedule,
      id: `s${String(i).padStart(3, '0')}`,
      builderReport: null,
      activeFrom: NOW,
    }));
    const tail = [
      { ...full[0], id: 's900' },
      { ...full[0], id: 's901' },
    ];
    const r = rig([]);
    r.findMany
      .mockReset()
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce(tail);
    await r.runner.runDue(NOW);
    expect(r.findMany).toHaveBeenCalledTimes(2);
    expect(r.findMany.mock.calls[1]?.[0]).toMatchObject({
      cursor: { id: 's099' },
      skip: 1,
      take: 100,
    });
  });

  it('asks once more after exactly one full page and stops on the empty one', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({
      ...schedule,
      id: `s${i}`,
      builderReport: null,
      activeFrom: NOW,
    }));
    const r = rig([]);
    r.findMany
      .mockReset()
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce([]);
    await expect(r.runner.runDue(NOW)).resolves.toBe(0);
    expect(r.findMany).toHaveBeenCalledTimes(2);
  });
});

describe('ScheduledReportRunner.runDue sending a standard report', () => {
  it('exports as the owner with the status filter and mails the live recipients with the agency wording', async () => {
    const r = rig([
      {
        ...schedule,
        builderReport: null,
        kind: 'CLIENT',
        statusFilter: 'ACTIVE',
        recipients: [
          user('a@example.test', 'BOSS'),
          user('gone@example.test', 'MANAGER', new Date('2026-01-01')),
          user('b@example.test', 'TL'),
        ],
      } as unknown as ScheduleRow,
    ]);
    await r.runner.runDue(NOW);
    expect(r.exportFn).toHaveBeenCalledWith(
      schedule.owner,
      'CLIENT',
      { from: '2026-11-16', to: '2026-11-22', status: 'ACTIVE' },
      NOW,
    );
    expect(r.wording).toHaveBeenCalledWith(
      schedule.owner,
      'SCHEDULED_REPORT_EMAIL',
    );
    expect(r.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'a@example.test, b@example.test' }),
    );
    expect(r.outcomeCalls()[0]?.[0].data).toEqual({
      status: 'SENT',
      error: null,
      rowCount: 1,
      recipientCount: 2,
    });
  });

  it('passes no status when the schedule has no filter', async () => {
    const r = rig([{ ...schedule, builderReport: null } as ScheduleRow]);
    await r.runner.runDue(NOW);
    expect(r.exportFn.mock.calls[0]?.[2].status).toBeUndefined();
  });

  it('drops a recipient whose role cannot receive a client revenue report', async () => {
    const r = rig([
      {
        ...schedule,
        builderReport: null,
        kind: 'CLIENT_PROFITABILITY',
        recipients: [
          user('tl@example.test', 'TL'),
          user('a@example.test', 'ACCOUNTS'),
        ],
      } as unknown as ScheduleRow,
    ]);
    await r.runner.runDue(NOW);
    expect(r.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'a@example.test' }),
    );
    expect(r.outcomeCalls()[0]?.[0].data.recipientCount).toBe(1);
  });

  it('stores NO_RECIPIENT and mails nothing when nobody can receive it', async () => {
    const r = rig([
      {
        ...schedule,
        builderReport: null,
        kind: 'CLIENT_PROFITABILITY',
        recipients: [
          user('tl@example.test', 'TL'),
          user('gone@example.test', 'BOSS', new Date('2026-01-01')),
        ],
      } as unknown as ScheduleRow,
    ]);
    await r.runner.runDue(NOW);
    expect(r.exportFn).not.toHaveBeenCalled();
    expect(r.send).not.toHaveBeenCalled();
    expect(r.outcomeCalls()[0]?.[0].data).toEqual({
      status: 'FAILED',
      error: NO_RECIPIENT,
      rowCount: null,
      recipientCount: null,
    });
  });

  it('stores SAVED_REPORT_GONE for a schedule with neither a kind nor a saved report', async () => {
    const r = rig([{ ...schedule, builderReport: null, kind: null }]);
    await r.runner.runDue(NOW);
    expect(r.send).not.toHaveBeenCalled();
    expect(r.outcomeCalls()[0]?.[0].data).toMatchObject({
      status: 'FAILED',
      error: SAVED_REPORT_GONE,
    });
  });
});

describe('ScheduledReportRunner.runDue sending a saved builder report', () => {
  beforeEach(() => {
    vi.mocked(builderRecipientRoles).mockReset();
    vi.mocked(builderRecipientRoles).mockResolvedValue(['RECRUITER']);
  });

  it('keeps recipients whose role is offered every column and builds the file as the owner', async () => {
    const r = rig([
      builderSchedule({
        recipients: [
          user('boss@example.test', 'BOSS'),
          user('rec@example.test', 'RECRUITER'),
        ],
      }),
    ]);
    await r.runner.runDue(NOW);
    expect(builderRecipientRoles).toHaveBeenCalledWith(
      expect.anything(),
      'agency-1',
      'CANDIDATES',
      ['name', 'stage'],
    );
    expect(r.csv).toHaveBeenCalledWith(
      schedule.owner,
      'CANDIDATES',
      {
        columns: ['name', 'stage'],
        from: '2026-11-16',
        to: '2026-11-22',
        q: undefined,
        filter: undefined,
      },
      NOW,
    );
    expect(r.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'rec@example.test' }),
    );
    expect(r.outcomeCalls()[0]?.[0].data).toEqual({
      status: 'SENT',
      error: null,
      rowCount: 2,
      recipientCount: 1,
    });
  });

  it('passes the saved search and filter through and titles the mail with the dataset', async () => {
    const r = rig([
      builderSchedule({
        builderReport: { ...savedReport, q: 'dee', filter: 'OPEN' },
        recipients: [user('rec@example.test', 'RECRUITER')],
      }),
    ]);
    await r.runner.runDue(NOW);
    expect(r.csv.mock.calls[0]?.[2]).toMatchObject({
      q: 'dee',
      filter: 'OPEN',
    });
    // The wording renders the title as the subject.
    expect(r.send.mock.calls[0]?.[0].subject).toBe('Pipeline (Candidates)');
  });

  it('stores NO_RECIPIENT and builds nothing when no recipient role is offered every column', async () => {
    const r = rig([
      builderSchedule({ recipients: [user('boss@example.test', 'BOSS')] }),
    ]);
    await r.runner.runDue(NOW);
    expect(r.csv).not.toHaveBeenCalled();
    expect(r.send).not.toHaveBeenCalled();
    expect(r.outcomeCalls()[0]?.[0].data).toMatchObject({
      status: 'FAILED',
      error: NO_RECIPIENT,
    });
  });

  it('stores SAVED_REPORT_GONE when the saved report was archived, and mails nothing', async () => {
    const r = rig([
      builderSchedule({
        builderReport: { ...savedReport, archivedAt: new Date('2026-11-01') },
        recipients: [user('rec@example.test', 'RECRUITER')],
      }),
    ]);
    await r.runner.runDue(NOW);
    expect(builderRecipientRoles).not.toHaveBeenCalled();
    expect(r.send).not.toHaveBeenCalled();
    expect(r.outcomeCalls()[0]?.[0].data).toEqual({
      status: 'FAILED',
      error: SAVED_REPORT_GONE,
      rowCount: null,
      recipientCount: null,
    });
  });
});

describe('ScheduledReportRunner failure reasons', () => {
  it('caps a Nest exception sentence at 300 characters', async () => {
    const long = 'x'.repeat(400);
    const r = rig([{ ...schedule, builderReport: null } as ScheduleRow]);
    r.exportFn.mockRejectedValue(new BadRequestException(long));
    await r.runner.runDue(NOW);
    expect(r.outcomeCalls()[0]?.[0].data.error).toBe('x'.repeat(300));
  });

  it('keeps a short Nest exception sentence whole', async () => {
    const r = rig([{ ...schedule, builderReport: null } as ScheduleRow]);
    r.exportFn.mockRejectedValue(new ConflictException(MAIL_NOT_SET_UP));
    await r.runner.runDue(NOW);
    expect(r.outcomeCalls()[0]?.[0].data.error).toBe(MAIL_NOT_SET_UP);
  });

  it('logs a relay failure reason as a warning with the raw text', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const r = rig([{ ...schedule, builderReport: null } as ScheduleRow]);
    r.send.mockRejectedValue(new MailSendError(RAW));
    await r.runner.runDue(NOW);
    expect(warn).toHaveBeenCalledWith(
      `A scheduled report email failed: ${RAW}`,
    );
  });

  it('stores UNKNOWN for a thrown value that is not an Error and logs an unknown name', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const r = rig([{ ...schedule, builderReport: null } as ScheduleRow]);
    r.exportFn.mockRejectedValue('boom');
    await r.runner.runDue(NOW);
    expect(r.outcomeCalls()[0]?.[0].data.error).toBe(UNKNOWN);
    expect(error).toHaveBeenCalledWith(
      'A scheduled report failed: unknown error',
    );
  });
});

describe('ScheduledReportRunner timer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('starts one unref-ed one-minute timer and clears it on destroy', () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearSpy = vi.spyOn(globalThis, 'clearInterval');
    const r = rig([]);
    r.runner.start();
    r.runner.start();
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), TICK_MS);
    expect(TICK_MS).toBe(60_000);
    const timer = setIntervalSpy.mock.results[0]?.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(false);
    r.runner.onModuleDestroy();
    expect(clearSpy).toHaveBeenCalledWith(timer);
    r.runner.start();
    expect(setIntervalSpy).toHaveBeenCalledTimes(2);
    r.runner.onModuleDestroy();
  });

  it('does not overlap ticks, and a failed tick resets so the next one runs', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const r = rig([]);
    let release: () => void = () => undefined;
    r.findMany.mockReset();
    r.findMany.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve([]);
        }),
    );
    const tick = (r.runner as unknown as { tick(): Promise<void> }).tick.bind(
      r.runner,
    );
    const first = tick();
    await vi.waitFor(() => expect(r.findMany).toHaveBeenCalledTimes(1));
    await tick();
    expect(r.findMany).toHaveBeenCalledTimes(1);
    release();
    await first;
    r.findMany.mockRejectedValueOnce(new RangeError('db query args'));
    await tick();
    expect(error).toHaveBeenCalledWith(
      'Scheduled reports tick failed: RangeError',
    );
    r.findMany.mockResolvedValueOnce([]);
    await tick();
    expect(r.findMany).toHaveBeenCalledTimes(3);
  });
});

describe('ScheduledReportRunner extra branches', () => {
  it('passes undefined to the builder for a saved report with a null search and filter', async () => {
    const r = rig([
      builderSchedule({
        builderReport: { ...savedReport, q: null, filter: null },
        recipients: [user('rec@example.test', 'RECRUITER')],
      }),
    ]);
    await r.runner.runDue(NOW);
    const query = r.csv.mock.calls[0]?.[2] as { q?: string; filter?: string };
    expect(query.q).toBeUndefined();
    expect(query.filter).toBeUndefined();
  });

  it('drops an archived recipient of a builder report and mails the live one', async () => {
    const r = rig([
      builderSchedule({
        recipients: [
          user('gone@example.test', 'RECRUITER', new Date('2026-01-01')),
          user('rec@example.test', 'RECRUITER'),
        ],
      }),
    ]);
    await r.runner.runDue(NOW);
    expect(r.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'rec@example.test' }),
    );
    expect(r.outcomeCalls()[0]?.[0].data.recipientCount).toBe(1);
  });

  it('stores NO_RECIPIENT for a standard report whose only recipient is archived', async () => {
    const r = rig([
      {
        ...schedule,
        builderReport: null,
        recipients: [user('gone@example.test', 'BOSS', new Date('2026-01-01'))],
      } as unknown as ScheduleRow,
    ]);
    await r.runner.runDue(NOW);
    expect(r.exportFn).not.toHaveBeenCalled();
    expect(r.outcomeCalls()[0]?.[0].data).toEqual({
      status: 'FAILED',
      error: NO_RECIPIENT,
      rowCount: null,
      recipientCount: null,
    });
  });

  it('a failing outcome write is logged by name and the next due schedule still runs', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const second = { ...schedule, id: 's2', builderReport: null };
    const r = rig([{ ...schedule, builderReport: null }, second]);
    r.updateMany.mockImplementation(
      (args: { where: { scheduleId?: string } }) =>
        args.where.scheduleId === 's1'
          ? Promise.reject(new RangeError('db down'))
          : Promise.resolve({ count: 1 }),
    );
    await expect(r.runner.runDue(NOW)).resolves.toBe(2);
    expect(r.send).toHaveBeenCalledTimes(2);
    expect(
      r
        .outcomeCalls()
        .map(
          (c) => (c[0] as { where: { scheduleId: string } }).where.scheduleId,
        ),
    ).toEqual(['s1', 's2']);
    expect(error).toHaveBeenCalledWith(
      'A scheduled report run could not be recorded: RangeError',
    );
  });

  it('selects the owner record access so a narrowed owner exports with it', async () => {
    const r = rig([]);
    await r.runner.runDue(NOW);
    expect(r.findMany.mock.calls[0]?.[0].select.owner).toEqual({
      select: {
        id: true,
        role: true,
        reportsToId: true,
        agencyId: true,
        recordScope: true,
        branch: true,
      },
    });
  });

  it('a tick whose stale close fails is logged, resets, and the next tick runs again', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const r = rig([]);
    r.updateMany.mockRejectedValueOnce(new RangeError('db down'));
    const tick = (r.runner as unknown as { tick(): Promise<void> }).tick.bind(
      r.runner,
    );
    await tick();
    expect(error).toHaveBeenCalledWith(
      'Scheduled reports tick failed: RangeError',
    );
    expect(r.findMany).not.toHaveBeenCalled();
    await tick();
    expect(r.findMany).toHaveBeenCalledTimes(1);
  });

  it('does not claim a run exactly at the activeFrom instant', async () => {
    const r = rig([{ ...schedule, builderReport: null, activeFrom: DUE }]);
    await expect(r.runner.runDue(NOW)).resolves.toBe(0);
    expect(r.createMany).not.toHaveBeenCalled();
  });
});

describe('ScheduledReportRunner.runDue isolates one schedule', () => {
  it('logs the error name only and still claims the next schedule when a claim throws', async () => {
    const r = rig([
      { ...schedule, id: 'bad' },
      { ...schedule, id: 'good' },
    ]);
    const err = new Error('insert ... args secret@example.com');
    err.name = 'PrismaClientKnownRequestError';
    r.createMany.mockRejectedValueOnce(err);
    const logged = vi
      .spyOn(
        (r.runner as unknown as { logger: { error: (m: string) => void } })
          .logger,
        'error',
      )
      .mockImplementation(() => undefined);
    const claimed = await r.runner.runDue(new Date('2026-11-25T06:00:00Z'));
    expect(r.createMany).toHaveBeenCalledTimes(2);
    expect(claimed).toBe(1);
    expect(logged).toHaveBeenCalledTimes(1);
    const line = String(logged.mock.calls[0]?.[0]);
    expect(line).toContain('bad');
    expect(line).toContain('PrismaClientKnownRequestError');
    expect(line).not.toContain('secret');
  });
});
