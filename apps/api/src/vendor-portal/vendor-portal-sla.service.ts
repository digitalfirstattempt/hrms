import { Injectable } from '@nestjs/common';
import { SLA_CLOCKS, type SlaClock, type SlaState } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { inAgency } from '../common/agency.js';
import { vendorCandidateScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { interviewStart } from '../interviews/schedule-round.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  HOUR_MS,
  feedbackWhere,
  slaTargets,
  stageClockWhere,
  type SlaTargets,
  type SlaWindow,
} from '../sla/sla-clock.js';
import type {
  ListVendorSlaQuery,
  VendorSlaCount,
  VendorSlaPage,
  VendorSlaRow,
} from './dto/vendor-sla.dto.js';

const CANDIDATE = { select: { id: true, name: true } } as const;

/**
 * The vendor's read-only view of turnaround (T-1906, F-156, D-1931). The clocks are the staff tracker's own
 * (`sla-clock.ts`, D-198), narrowed to the signed-in vendor's candidates (`vendorCandidateScope`, so a recruiter
 * seat sees only what it added) and to the fields a vendor may see. Nothing here selects a staff member, client,
 * requirement or interview id.
 */
@Injectable()
export class VendorPortalSlaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  private own(vendor: VendorSession): Prisma.CandidateWhereInput {
    return { AND: [inAgency(vendor), vendorCandidateScope(vendor)] };
  }

  async list(
    vendor: VendorSession,
    query: ListVendorSlaQuery,
    now: Date = new Date(),
  ): Promise<VendorSlaPage> {
    const targets = await slaTargets(this.settings, vendor.agencyId);
    const window: SlaWindow = query.state
      ? {
          state: query.state,
          cutoff: new Date(now.getTime() - targets[query.clock]),
        }
      : null;
    const candidate = this.own(vendor);

    const found = await this.prisma.$transaction(async (tx) => {
      const counts = await this.counts(tx, candidate, targets, now);
      if (query.clock === 'FEEDBACK') {
        const where: Prisma.InterviewWhereInput = {
          AND: [feedbackWhere(now, window), { submission: { candidate } }],
        };
        const [rows, total] = await Promise.all([
          tx.interview.findMany({
            where,
            select: {
              scheduledAt: true,
              timeSet: true,
              submission: { select: { candidate: CANDIDATE } },
            },
            orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.interview.count({ where }),
        ]);
        return {
          counts,
          total,
          items: rows.map((row) =>
            this.row(
              'FEEDBACK',
              row.submission.candidate,
              interviewStart(row),
              targets,
              now,
              {
                interviewAt: row.scheduledAt.toISOString(),
                timeSet: row.timeSet,
              },
            ),
          ),
        };
      }
      const where: Prisma.SubmissionWhereInput = {
        AND: [stageClockWhere(query.clock, window), { candidate }],
      };
      const [rows, total] = await Promise.all([
        tx.submission.findMany({
          where,
          select: {
            candidate: CANDIDATE,
            stageChanges: {
              select: { createdAt: true },
              orderBy: [{ createdAt: 'desc' }],
              take: 1,
            },
          },
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        tx.submission.count({ where }),
      ]);
      return {
        counts,
        total,
        items: rows.map((row) =>
          this.row(
            query.clock,
            row.candidate,
            row.stageChanges[0].createdAt,
            targets,
            now,
            { interviewAt: null, timeSet: true },
          ),
        ),
      };
    }, READ_TRANSACTION);

    return {
      items: found.items,
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      counts: found.counts,
    };
  }

  private async counts(
    tx: Prisma.TransactionClient,
    candidate: Prisma.CandidateWhereInput,
    targets: SlaTargets,
    now: Date,
  ): Promise<VendorSlaCount[]> {
    const past = (clock: SlaClock): SlaWindow => ({
      state: 'BREACHED',
      cutoff: new Date(now.getTime() - targets[clock]),
    });
    const count = (clock: SlaClock, window: SlaWindow): Promise<number> =>
      clock === 'FEEDBACK'
        ? tx.interview.count({
            where: {
              AND: [feedbackWhere(now, window), { submission: { candidate } }],
            },
          })
        : tx.submission.count({
            where: { AND: [stageClockWhere(clock, window), { candidate }] },
          });
    return Promise.all(
      SLA_CLOCKS.map(async (clock) => {
        const [running, pastTarget] = await Promise.all([
          count(clock, null),
          count(clock, past(clock)),
        ]);
        return {
          clock,
          running,
          pastTarget,
          targetHours: Math.round(targets[clock] / HOUR_MS),
        };
      }),
    );
  }

  private row(
    clock: SlaClock,
    candidate: { id: string; name: string },
    startedAt: Date,
    targets: SlaTargets,
    now: Date,
    interview: Pick<VendorSlaRow, 'interviewAt' | 'timeSet'>,
  ): VendorSlaRow {
    const dueAt = startedAt.getTime() + targets[clock];
    const state: SlaState = dueAt <= now.getTime() ? 'BREACHED' : 'ON_TRACK';
    return {
      clock,
      candidate,
      ...interview,
      startedAt: startedAt.toISOString(),
      elapsedHours: Math.max(
        0,
        Math.floor((now.getTime() - startedAt.getTime()) / HOUR_MS),
      ),
      state,
    };
  }
}
