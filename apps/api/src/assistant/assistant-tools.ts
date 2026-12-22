import {
  REPORT_KINDS,
  REQUIREMENT_STATUSES,
  type ReportKind,
} from '@fa/shared';
import { Injectable } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { candidateScope, requirementScope } from '../common/data-scope.js';
import { isRealDay } from '../common/date-only.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { formatRupees } from '../payments/rupees.js';
import { percentText } from '../reports/report-csv.js';
import { ReportsService } from '../reports/reports.service.js';
import type { ReportCell } from '../reports/dto/report.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** Rows one lookup hands to the model. Every lookup says how many more there are. */
export const TOOL_ROW_LIMIT = 20;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const INT_MAX = 2_147_483_647;

/** What `pipeline_summary` counts as a joining, for the model to repeat in its answer. */
export const JOININGS_MEANS =
  'joinings with a joining date in the window, for candidates who are at Joined now';

/** A model-supplied input that does not fit. The sentence goes back to the model to correct itself. */
export class ToolInputError extends Error {}

type Input = Record<string, unknown>;

function optionalText(
  input: Input,
  key: string,
  max = 100,
): string | undefined {
  const value = input[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.trim().length > max) {
    throw new ToolInputError(
      `${key} must be text of at most ${max} characters.`,
    );
  }
  return value.trim();
}

function optionalDay(input: Input, key: string): string | undefined {
  const value = optionalText(input, key, 40);
  if (value !== undefined && !(DAY.test(value) && isRealDay(value))) {
    throw new ToolInputError(`${key} must be a real day written YYYY-MM-DD.`);
  }
  return value;
}

function optionalInt(
  input: Input,
  key: string,
  min: number,
  max: number,
): number | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (
    !Number.isInteger(value) ||
    (value as number) < min ||
    (value as number) > max
  ) {
    throw new ToolInputError(
      `${key} must be a whole number from ${min} to ${max}.`,
    );
  }
  return value as number;
}

function optionalChoice<T extends string>(
  input: Input,
  key: string,
  values: readonly T[],
): T | undefined {
  const value = optionalText(input, key, 40);
  if (value === undefined) return undefined;
  const found = values.find((v) => v === value);
  if (found === undefined) {
    throw new ToolInputError(`${key} must be one of: ${values.join(', ')}.`);
  }
  return found;
}

export const padded = (prefix: string, code: number) =>
  `${prefix}-${String(code).padStart(4, '0')}`;

const WINDOW = {
  from: {
    type: 'string',
    description:
      'First day, YYYY-MM-DD, India time. Default: first of this month.',
  },
  to: {
    type: 'string',
    description:
      'Last day, YYYY-MM-DD, inclusive. Default: last of this month.',
  },
} as const;

/**
 * What the model may look up (T-603, D-094). Each tool is read-only and runs as the signed-in
 * user: the report tools go through `ReportsService` (the reports' own roles, counts and data
 * scope), the other two `AND` `requirementScope` / `candidateScope` into the query. The model
 * names filters only; it never names a user, a role, an owner or a scope, and there is no
 * tool that writes.
 */
export const ASSISTANT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'pipeline_summary',
    description:
      'Counts for everything the user may see over a window: submissions made, interviews held, ' +
      'selections, joinings (by joining date, candidates at Joined now) and the success rate (joinings / submissions). ' +
      'Use it for "how many joinings / submissions / interviews this month".',
    input_schema: { type: 'object', properties: { ...WINDOW } },
  },
  {
    name: 'run_report',
    description:
      'One of the standard reports, one row per recruiter, team, client, job or vendor with the ' +
      `same counts, plus a totals row. Shows at most ${TOOL_ROW_LIMIT} rows and says how many more match. ` +
      'Use it to break a number down or to rank.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...REPORT_KINDS] },
        ...WINDOW,
        q: { type: 'string', description: 'Part of a name to search for.' },
        status: {
          type: 'string',
          description:
            'Status of the client, job or vendor, or the expense category. Only some reports have one.',
        },
      },
      required: ['kind'],
    },
  },
  {
    name: 'find_requirements',
    description:
      'Job openings the user may see: code, title, client, location, openings, priority and the ' +
      `job description. At most ${TOOL_ROW_LIMIT}. Use it to find the job a candidate should be matched to.`,
    input_schema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Part of the title or client name.' },
        status: {
          type: 'string',
          enum: [...REQUIREMENT_STATUSES],
          description: 'Default OPEN.',
        },
      },
    },
  },
  {
    name: 'find_candidates',
    description:
      'Candidates the user may see, to match to a job. Candidates have no name here, only a code ' +
      '(CAND-0001), experience in months, location, notice period in days, expected CTC, education ' +
      `and current company. At most ${TOOL_ROW_LIMIT}, newest first. Pass requirementCode (the number in ` +
      'REQ-0012) to leave out people already submitted to that job.',
    input_schema: {
      type: 'object',
      properties: {
        q: {
          type: 'string',
          description:
            'Text to look for in education, current company, location and notes (skills are often in notes).',
        },
        location: {
          type: 'string',
          description: 'Part of the current location.',
        },
        minExperienceMonths: { type: 'integer' },
        maxExperienceMonths: { type: 'integer' },
        maxNoticePeriodDays: { type: 'integer' },
        requirementCode: { type: 'integer' },
      },
    },
  },
];

@Injectable()
export class AssistantTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
  ) {}

  /** Runs one lookup as `user` and returns what the model reads: JSON text. */
  async run(user: Caller, name: string, input: unknown): Promise<string> {
    const args: Input =
      typeof input === 'object' && input !== null ? (input as Input) : {};
    switch (name) {
      case 'pipeline_summary':
        return JSON.stringify({
          ...(await this.reports.summary(user, {
            from: optionalDay(args, 'from'),
            to: optionalDay(args, 'to'),
          })),
          // So the answer can say what the number counts (D-095: one definition on Reports, Performance and the dashboard).
          joinings_means: JOININGS_MEANS,
        });
      case 'run_report':
        return JSON.stringify(await this.report(user, args));
      case 'find_requirements':
        return JSON.stringify(await this.requirements(user, args));
      case 'find_candidates':
        return JSON.stringify(await this.candidates(user, args));
      default:
        throw new ToolInputError(`There is no tool called ${name}.`);
    }
  }

  private async report(user: Caller, args: Input) {
    const kind = optionalChoice<ReportKind>(args, 'kind', REPORT_KINDS);
    if (kind === undefined) throw new ToolInputError('kind is required.');
    const report = await this.reports.list(user, kind, {
      page: 1,
      pageSize: TOOL_ROW_LIMIT,
      from: optionalDay(args, 'from'),
      to: optionalDay(args, 'to'),
      q: optionalText(args, 'q'),
      status: optionalText(args, 'status', 40),
    });
    // Money cells are paise and margins basis points on the wire; the model reads rupees and a percent with its unit.
    const cells = (row: ReportCell[]) =>
      row.map((cell, i) => {
        const format = report.columns[i]?.format;
        if (typeof cell !== 'number') return cell;
        if (format === 'MONEY') return formatRupees(cell);
        if (format === 'BASIS_POINTS') return `${percentText(cell)}%`;
        return cell;
      });
    return {
      report: report.title,
      from: report.from,
      to: report.to,
      columns: report.columns.map((c) => c.label),
      rows: report.items.map((row) => cells(row.cells)),
      matchingRows: report.total,
      shownRows: report.items.length,
      totals: cells(report.totals),
    };
  }

  private async requirements(user: Caller, args: Input) {
    const status =
      optionalChoice(args, 'status', REQUIREMENT_STATUSES) ?? 'OPEN';
    const q = optionalText(args, 'q');
    const where: Prisma.RequirementWhereInput = {
      AND: [
        requirementScope(user),
        { archivedAt: null, client: { archivedAt: null }, status },
        q
          ? {
              OR: [
                { title: { contains: q, mode: 'insensitive' } },
                { client: { name: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.requirement.findMany({
          where,
          select: {
            code: true,
            title: true,
            location: true,
            openings: true,
            priority: true,
            description: true,
            client: { select: { name: true } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: TOOL_ROW_LIMIT,
        }),
        this.prisma.requirement.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      matching: total,
      shown: rows.length,
      requirements: rows.map((r) => ({
        code: padded('REQ', r.code),
        title: r.title,
        client: r.client.name,
        location: r.location,
        openings: r.openings,
        priority: r.priority,
        description: r.description?.slice(0, 1000) ?? null,
      })),
    };
  }

  private async candidates(user: Caller, args: Input) {
    const q = optionalText(args, 'q');
    const location = optionalText(args, 'location', 80);
    const minMonths = optionalInt(args, 'minExperienceMonths', 0, 1200);
    const maxMonths = optionalInt(args, 'maxExperienceMonths', 0, 1200);
    const maxNotice = optionalInt(args, 'maxNoticePeriodDays', 0, 365);
    const requirementCode = optionalInt(args, 'requirementCode', 1, INT_MAX);

    const filters: Prisma.CandidateWhereInput[] = [
      candidateScope(user),
      { archivedAt: null },
    ];
    if (requirementCode !== undefined) {
      // The job must be one the user may see; a code outside the scope is the same "no such job".
      const job = await this.prisma.requirement.findFirst({
        where: {
          AND: [
            requirementScope(user),
            { archivedAt: null, code: requirementCode },
          ],
        },
        select: { id: true },
      });
      if (!job) throw new ToolInputError('There is no such job.');
      filters.push({
        submissions: { none: { requirementId: job.id, archivedAt: null } },
      });
    }
    if (q) {
      const contains = { contains: q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { education: contains },
          { currentCompany: contains },
          { currentLocation: contains },
          { notes: contains },
        ],
      });
    }
    if (location) {
      filters.push({
        currentLocation: { contains: location, mode: 'insensitive' },
      });
    }
    if (minMonths !== undefined) {
      filters.push({ experienceMonths: { gte: minMonths } });
    }
    if (maxMonths !== undefined) {
      filters.push({ experienceMonths: { lte: maxMonths } });
    }
    if (maxNotice !== undefined) {
      filters.push({ noticePeriodDays: { lte: maxNotice } });
    }
    const where: Prisma.CandidateWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction(
      [
        // Only what a match needs. Never the name, phone, email, notes or resume.
        this.prisma.candidate.findMany({
          where,
          select: {
            code: true,
            experienceMonths: true,
            currentLocation: true,
            noticePeriodDays: true,
            expectedCtcPaise: true,
            education: true,
            currentCompany: true,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: TOOL_ROW_LIMIT,
        }),
        this.prisma.candidate.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      matching: total,
      shown: rows.length,
      candidates: rows.map((c) => ({
        code: padded('CAND', c.code),
        experienceMonths: c.experienceMonths,
        currentLocation: c.currentLocation,
        noticePeriodDays: c.noticePeriodDays,
        expectedCtc:
          c.expectedCtcPaise === null ? null : formatRupees(c.expectedCtcPaise),
        education: c.education,
        currentCompany: c.currentCompany,
      })),
    };
  }
}
