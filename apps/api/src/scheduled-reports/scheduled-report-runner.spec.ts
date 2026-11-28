import { BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
import { ScheduledReportRunner } from './scheduled-report-runner.js';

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
    expect(error).toHaveBeenCalledWith(expect.stringContaining('boom'));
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
