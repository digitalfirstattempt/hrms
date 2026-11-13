import { ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import type { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import { MailSendError } from '../mail/mail.service.js';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ReportsService } from '../reports/reports.service.js';
import { ScheduledReportRunner, TICK_MS } from './scheduled-report-runner.js';

// Friday 13 Nov 2026, 11:30 India time; a weekly Friday 09:00 schedule was due at 03:30 UTC today.
const NOW = new Date('2026-11-13T06:00:00Z');
const DUE = new Date('2026-11-13T03:30:00Z');

const owner = { id: 'boss', role: 'BOSS', reportsToId: null, agencyId: 'ag-1' };
const schedule = (over: Record<string, unknown> = {}) => ({
  id: 'sc1', kind: 'RECRUITER', statusFilter: null, frequency: 'WEEKLY', weekday: 5, dayOfMonth: null, sendMinute: 540,
  activeFrom: new Date('2026-11-01T00:00:00Z'), owner,
  recipients: [{ user: { email: 'a@x.test', archivedAt: null } }, { user: { email: 'gone@x.test', archivedAt: NOW } }],
  ...over,
});

function setup() {
  const db = {
    scheduledReport: { findMany: vi.fn().mockResolvedValue([schedule()]) },
    scheduledReportRun: { updateMany: vi.fn().mockResolvedValue({ count: 1 }), createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const reports = { export: vi.fn().mockResolvedValue({ rowCount: 5, fileName: 'r.csv', csv: 'a,b' }) };
  const mail = { send: vi.fn().mockResolvedValue(undefined) };
  const branding = { wording: vi.fn().mockResolvedValue({ agencyName: 'Acme', subject: 'S', body: 'B' }) };
  const runner = new ScheduledReportRunner(db as unknown as PrismaService, reports as unknown as ReportsService, mail as unknown as MailService, branding as unknown as AgencyBrandingService);
  return { runner, db, reports, mail, branding };
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const finalWrite = (db: ReturnType<typeof setup>['db']) =>
  db.scheduledReportRun.updateMany.mock.calls.find((c) => c[0].where.scheduleId === 'sc1')?.[0];

describe('runDue', () => {
  it('reads only live schedules of live owners and closes a run stuck PENDING for over 10 minutes as FAILED', async () => {
    const { runner, db } = setup();
    await runner.runDue(NOW);
    expect(db.scheduledReport.findMany.mock.calls[0][0].where).toEqual({ archivedAt: null, paused: false, owner: { archivedAt: null } });
    const stale = db.scheduledReportRun.updateMany.mock.calls[0][0];
    expect(stale.where.status).toBe('PENDING');
    expect(stale.data.status).toBe('FAILED');
    expect(stale.data.error).toContain('server stopped');
  });

  it('claims a due run once, sends the owner report for the dates before it, and records SENT with the counts', async () => {
    const { runner, db, reports, mail, branding } = setup();
    expect(await runner.runDue(NOW)).toBe(1);
    expect(db.scheduledReportRun.createMany).toHaveBeenCalledWith({ data: [{ scheduleId: 'sc1', dueAt: DUE, status: 'PENDING' }], skipDuplicates: true });
    expect(reports.export).toHaveBeenCalledWith(owner, 'RECRUITER', { from: '2026-11-06', to: '2026-11-12', status: undefined }, NOW);
    expect(branding.wording).toHaveBeenCalledWith(owner, 'SCHEDULED_REPORT_EMAIL');
    const sent = mail.send.mock.calls[0][0];
    expect(sent.to).toBe('a@x.test');
    expect(finalWrite(db)).toEqual({
      where: { scheduleId: 'sc1', dueAt: DUE, status: 'PENDING' },
      data: { status: 'SENT', error: null, rowCount: 5, recipientCount: 1 },
    });
  });

  it('passes the saved status filter to the report', async () => {
    const { runner, db, reports } = setup();
    db.scheduledReport.findMany.mockResolvedValue([schedule({ kind: 'CLIENT', statusFilter: 'ACTIVE' })]);
    await runner.runDue(NOW);
    expect(reports.export.mock.calls[0][2].status).toBe('ACTIVE');
  });

  it('never sends twice: a run another tick already claimed is skipped', async () => {
    const { runner, db, mail } = setup();
    db.scheduledReportRun.createMany.mockResolvedValue({ count: 0 });
    expect(await runner.runDue(NOW)).toBe(0);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('skips a schedule whose latest due time is not after it was activated (no catch-up for the past)', async () => {
    const { runner, db, mail } = setup();
    db.scheduledReport.findMany.mockResolvedValue([schedule({ activeFrom: NOW })]);
    expect(await runner.runDue(NOW)).toBe(0);
    expect(db.scheduledReportRun.createMany).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('records FAILED with a plain sentence when every recipient has left, and sends nothing', async () => {
    const { runner, db, mail, reports } = setup();
    db.scheduledReport.findMany.mockResolvedValue([schedule({ recipients: [{ user: { email: 'g@x.test', archivedAt: NOW } }] })]);
    await runner.runDue(NOW);
    expect(finalWrite(db).data).toMatchObject({ status: 'FAILED', error: expect.stringContaining('None of the people'), rowCount: null, recipientCount: null });
    expect(reports.export).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('keeps the sentence of a Nest exception, cut to 300 characters', async () => {
    const { runner, db, reports } = setup();
    reports.export.mockRejectedValue(new ForbiddenException('x'.repeat(400)));
    await runner.runDue(NOW);
    expect(finalWrite(db).data.error).toHaveLength(300);
    reports.export.mockRejectedValue(new ConflictException('Over the row cap.'));
    await runner.runDue(NOW);
    expect(db.scheduledReportRun.updateMany.mock.calls.at(-1)?.[0].data.error).toBe('Over the row cap.');
  });

  it('keeps the sentence of a relay failure', async () => {
    const { runner, db, mail } = setup();
    mail.send.mockRejectedValue(new MailSendError('The relay refused the message.'));
    await runner.runDue(NOW);
    expect(finalWrite(db).data).toMatchObject({ status: 'FAILED', error: 'The relay refused the message.' });
  });

  it('stores a generic line for an unexpected error and logs the reason, not the stored text', async () => {
    const { runner, db, reports } = setup();
    reports.export.mockRejectedValue(new Error('pg: connection secret'));
    await runner.runDue(NOW);
    expect(finalWrite(db).data.error).toBe('The report could not be sent.');
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).toContain('connection secret');
    reports.export.mockRejectedValue('plain string');
    await runner.runDue(NOW);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[1][0])).toContain('plain string');
  });

  it('pages through schedules by id until a short page', async () => {
    const { runner, db } = setup();
    const full = Array.from({ length: 100 }, (_v, i) => schedule({ id: `s${String(i).padStart(3, '0')}`, activeFrom: NOW }));
    db.scheduledReport.findMany.mockResolvedValueOnce(full).mockResolvedValueOnce([]);
    await runner.runDue(NOW);
    expect(db.scheduledReport.findMany).toHaveBeenCalledTimes(2);
    expect(db.scheduledReport.findMany.mock.calls[1][0]).toMatchObject({ cursor: { id: 's099' }, skip: 1 });
  });
});

describe('timer', () => {
  it('ticks every minute, starts once and stops on destroy', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { runner, db } = setup();
    db.scheduledReport.findMany.mockResolvedValue([]);
    runner.start();
    runner.start();
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(db.scheduledReport.findMany).toHaveBeenCalledTimes(1);
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(TICK_MS * 3);
    expect(db.scheduledReport.findMany).toHaveBeenCalledTimes(1);
  });

  it('logs a failed tick and keeps ticking, and does not overlap itself', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { runner, db } = setup();
    db.scheduledReport.findMany.mockRejectedValue(new Error('db down'));
    runner.start();
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).toContain('db down');
    db.scheduledReport.findMany.mockRejectedValue('str');
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[1][0])).toContain('str');

    let release: () => void = () => undefined;
    db.scheduledReport.findMany.mockReset();
    db.scheduledReport.findMany.mockImplementation(() => new Promise((r) => { release = () => r([]); }));
    await vi.advanceTimersByTimeAsync(TICK_MS);
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(db.scheduledReport.findMany).toHaveBeenCalledTimes(1);
    release();
    runner.onModuleDestroy();
  });
});
