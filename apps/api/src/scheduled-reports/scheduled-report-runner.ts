import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  BUILDER_DATASET_LABEL,
  REPORT_LABEL,
  canReceiveReport,
  type BuilderDataset,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import {
  MAIL_SEND_FAILED,
  MailSendError,
  MailService,
} from '../mail/mail.service.js';
import { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import { scheduledReportMail } from '../mail/scheduled-report-mail.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { builderRecipientRoles } from '../reports/builder-recipients.js';
import { ReportBuilderService } from '../reports/report-builder.service.js';
import { ReportsService } from '../reports/reports.service.js';
import {
  INTERRUPTED,
  NO_RECIPIENT,
  SAVED_REPORT_GONE,
  UNKNOWN,
} from './run-error.js';
import { latestDue, reportDates } from './schedule-due.js';

/** How often the runner looks for due schedules. */
export const TICK_MS = 60_000;

/** A run still PENDING this long after it was claimed was cut short by a stop; it is closed as FAILED. */
const STALE_PENDING_MS = 10 * 60_000;

const PAGE = 100;

/** The name of an error, for the log: a database error's message holds query arguments, so it is never logged. */
function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown error';
}
const MAX_ERROR_LENGTH = 300;

const SCHEDULE_SELECT = {
  id: true,
  kind: true,
  builderReport: {
    select: {
      name: true,
      dataset: true,
      columns: true,
      q: true,
      filter: true,
      archivedAt: true,
    },
  },
  statusFilter: true,
  frequency: true,
  weekday: true,
  dayOfMonth: true,
  sendMinute: true,
  activeFrom: true,
  owner: {
    // The record access too (T-865): the export runs under the owner's reach, not the role default.
    select: {
      id: true,
      role: true,
      reportsToId: true,
      agencyId: true,
      recordScope: true,
      branch: true,
    },
  },
  recipients: {
    select: { user: { select: { email: true, archivedAt: true, role: true } } },
  },
} as const;

type Schedule = Prisma.ScheduledReportGetPayload<{
  select: typeof SCHEDULE_SELECT;
}>;

/**
 * Sends the scheduled reports that are due (T-811, D-144). `runDue(now)` is the whole job and takes
 * the moment as an argument, so tests drive it with a fake clock; `start()` (called from `main.ts`
 * only, so no test app ticks by itself) calls it every minute from one in-process timer, like the login
 * throttle it assumes one API instance (D-020).
 *
 * At most one send per schedule and due time: the run row is inserted first and the unique key on
 * schedule and due time lets only one insert win, so a restart or a second tick never sends twice. A
 * run that was claimed and then cut short stays unsent (closed FAILED later); it is never retried.
 */
@Injectable()
export class ScheduledReportRunner implements OnModuleDestroy {
  private readonly logger = new Logger(ScheduledReportRunner.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly mail: MailService,
    private readonly branding: AgencyBrandingService,
    private readonly builder: ReportBuilderService,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    // The timer must never keep the process alive on shutdown.
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.runDue(new Date());
    } catch (err) {
      this.logger.error(`Scheduled reports tick failed: ${errorName(err)}`);
    } finally {
      this.running = false;
    }
  }

  /** Runs every due schedule once. Returns how many runs this call claimed. */
  async runDue(now: Date): Promise<number> {
    await this.closeStale(now);
    let claimed = 0;
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.scheduledReport.findMany({
        where: {
          archivedAt: null,
          paused: false,
          owner: { archivedAt: null },
        },
        select: SCHEDULE_SELECT,
        orderBy: { id: 'asc' },
        take: PAGE,
        ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      });
      for (const schedule of page) {
        try {
          const due = latestDue(schedule, now);
          if (due <= schedule.activeFrom) continue;
          const { count } = await this.prisma.scheduledReportRun.createMany({
            data: [{ scheduleId: schedule.id, dueAt: due, status: 'PENDING' }],
            skipDuplicates: true,
          });
          if (count === 0) continue;
          claimed += 1;
          await this.deliver(schedule, due, now);
        } catch (err) {
          // One schedule's database error must not stop the others; the next tick tries it again.
          this.logger.error(
            `Scheduled report ${schedule.id} failed: ${errorName(err)}`,
          );
        }
      }
      if (page.length < PAGE) return claimed;
      cursor = page[page.length - 1].id;
    }
  }

  private async closeStale(now: Date): Promise<void> {
    await this.prisma.scheduledReportRun.updateMany({
      where: {
        status: 'PENDING',
        updatedAt: { lt: new Date(now.getTime() - STALE_PENDING_MS) },
      },
      data: { status: 'FAILED', error: INTERRUPTED },
    });
  }

  /** Builds the report as the owner, mails it and records how it ended. Never throws. */
  private async deliver(
    schedule: Schedule,
    due: Date,
    now: Date,
  ): Promise<void> {
    const outcome = await this.send(schedule, due, now).then(
      (done) => ({ status: 'SENT' as const, error: null, ...done }),
      (err: unknown) => ({
        status: 'FAILED' as const,
        error: this.reasonOf(err),
        rowCount: null,
        recipientCount: null,
      }),
    );
    try {
      await this.prisma.scheduledReportRun.updateMany({
        where: {
          scheduleId: schedule.id,
          dueAt: due,
          status: 'PENDING',
        },
        data: outcome,
      });
    } catch (err) {
      // The run stays PENDING and `closeStale` ends it as FAILED; the other schedules of the page still go out.
      this.logger.error(
        `A scheduled report run could not be recorded: ${errorName(err)}`,
      );
    }
  }

  private async send(
    schedule: Schedule,
    due: Date,
    now: Date,
  ): Promise<{ rowCount: number; recipientCount: number }> {
    const { from, to: end } = reportDates(schedule.frequency, due);
    const live = schedule.recipients.filter((r) => r.user.archivedAt === null);
    let title: string;
    let to: string[];
    let file: { fileName: string; csv: string; rowCount: number };
    if (schedule.builderReport) {
      // A saved builder report (T-2300): the schedule's window overrides the saved period, the columns are the owner's
      // today, and a recipient whose role is not offered every column is dropped, so a role change never leaks a column.
      const saved = schedule.builderReport;
      if (saved.archivedAt !== null) {
        throw new ConflictException(SAVED_REPORT_GONE);
      }
      const dataset = saved.dataset as BuilderDataset;
      const roles = await builderRecipientRoles(
        this.prisma,
        schedule.owner.agencyId,
        dataset,
        saved.columns,
      );
      to = live
        .filter((r) => roles.includes(r.user.role))
        .map((r) => r.user.email);
      if (to.length === 0) throw new ConflictException(NO_RECIPIENT);
      title = `${saved.name} (${BUILDER_DATASET_LABEL[dataset]})`;
      file = await this.builder.csv(
        schedule.owner,
        dataset,
        {
          columns: saved.columns,
          from,
          to: end,
          q: saved.q ?? undefined,
          filter: saved.filter ?? undefined,
        },
        now,
      );
    } else if (schedule.kind) {
      const kind = schedule.kind;
      // A client revenue report skips a recipient whose role cannot open it (a TL on Client profitability, say), so
      // an older schedule or a role change never mails client rates (T-1767, D-2172, Excel FLOW-016).
      to = live
        .filter((r) => canReceiveReport(r.user.role, kind))
        .map((r) => r.user.email);
      if (to.length === 0) throw new ConflictException(NO_RECIPIENT);
      title = REPORT_LABEL[kind];
      // The owner's own scope, read fresh: a role change since the schedule was saved applies here.
      file = await this.reports.export(
        schedule.owner,
        kind,
        { from, to: end, status: schedule.statusFilter ?? undefined },
        now,
      );
    } else {
      throw new ConflictException(SAVED_REPORT_GONE);
    }
    const wording = await this.branding.wording(
      schedule.owner,
      'SCHEDULED_REPORT_EMAIL',
    );
    await this.mail.send(
      scheduledReportMail(
        {
          title,
          from,
          to: end,
          rowCount: file.rowCount,
          fileName: file.fileName,
          csv: file.csv,
        },
        to,
        wording,
      ),
    );
    return { rowCount: file.rowCount, recipientCount: to.length };
  }

  /**
   * The sentence a failed run stores: a Nest exception (not set up, over the row cap, no permission)
   * already carries one. A relay failure stores `MAIL_SEND_FAILED` (staff read the last run) and its
   * reason (host, port, driver text) goes to the log only (T-2398a). Anything else is logged and stored as a plain line.
   */
  private reasonOf(err: unknown): string {
    if (err instanceof HttpException) {
      return err.message.slice(0, MAX_ERROR_LENGTH);
    }
    if (err instanceof MailSendError) {
      this.logger.warn(`A scheduled report email failed: ${err.message}`);
      return MAIL_SEND_FAILED;
    }
    this.logger.error(`A scheduled report failed: ${errorName(err)}`);
    return UNKNOWN;
  }
}
