import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  TIMESHEET_EVIDENCE_MAX_FILES,
  TIMESHEET_WORKED_STATUSES,
  type TimesheetDayStatus,
  type TimesheetStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { storedFileName } from '../candidates/resume-file.js';
import { lockClient } from '../clients/lock-client.js';
import { FileStorageService } from '../common/file-storage.service.js';
import {
  deploymentTimesheetScope,
  employeeDeploymentScope,
} from '../common/data-scope.js';
import {
  fromDbDate,
  indiaDay,
  monthEndOf,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { StoredFile } from '../common/stored-file-download.js';
import {
  documentType,
  isDocumentMimeType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ApproveTimesheetDto } from './dto/approve-timesheet.dto.js';
import type { CreateTimesheetDto } from './dto/create-timesheet.dto.js';
import type { ListTimesheetsQuery } from './dto/list-timesheets.query.js';
import type { MissingTimesheetsQuery } from './dto/missing-timesheets.query.js';
import type { SaveTimesheetDaysDto } from './dto/save-timesheet-days.dto.js';
import type {
  ReopenTimesheetDto,
  ReverseTimesheetApprovalDto,
  VerifyTimesheetDto,
} from './dto/timesheet-step.dto.js';
import type {
  MissingTimesheetPage,
  TimesheetEvidenceFile,
  TimesheetPage,
  TimesheetResponse,
  TimesheetSummaryRow,
} from './dto/timesheet.response.js';
import {
  deploymentDaysIn,
  summarize,
  type DayCount,
} from './timesheet-days.js';
import { LimitsService } from '../limits/limits.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const PERSON = { select: { id: true, name: true } } as const;

const HEAD_SELECT = {
  id: true,
  month: true,
  status: true,
  updatedAt: true,
  deployment: {
    select: {
      id: true,
      site: true,
      branch: true,
      startsOn: true,
      endsOn: true,
      user: PERSON,
      client: { select: { id: true, code: true, name: true } },
    },
  },
} satisfies Prisma.DeploymentTimesheetSelect;

const DETAIL_SELECT = {
  ...HEAD_SELECT,
  verifiedAt: true,
  verifiedBy: PERSON,
  approverName: true,
  approvedOn: true,
  approvedNote: true,
  clientApprovedAt: true,
  clientApprovedBy: PERSON,
  days: {
    select: { day: true, status: true, workedMinutes: true, note: true },
    orderBy: { day: 'asc' },
  },
  evidence: {
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
  changes: {
    select: {
      fromStatus: true,
      toStatus: true,
      note: true,
      createdAt: true,
      changedBy: PERSON,
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.DeploymentTimesheetSelect;

type HeadRow = Prisma.DeploymentTimesheetGetPayload<{
  select: typeof HEAD_SELECT;
}>;
type DetailRow = Prisma.DeploymentTimesheetGetPayload<{
  select: typeof DETAIL_SELECT;
}>;

const FUTURE_MONTH_LIST = 'Choose a month that has begun.';
const DEPLOYMENT_NOT_FOUND = 'This deployment was not found.';
const TIMESHEET_NOT_FOUND = 'This timesheet was not found.';
const EVIDENCE_NOT_FOUND = 'This file was not found.';
const FUTURE_MONTH = 'A timesheet cannot start for a month that has not begun.';
const FUTURE_DAY =
  'Only Holiday and Week off can be recorded for a day that has not come yet.';
const NOT_PAST =
  'Every day must be in the past before you verify. Try again after the last day.';
const NOT_IN_MONTH = 'This deployment does not run in that month.';
const ALREADY_EXISTS =
  'This deployment already has a timesheet for that month.';
const NOT_DRAFT = 'Only a draft timesheet can be changed. Reopen it first.';
const NOT_VERIFIED = 'Only a verified timesheet can take this step.';
const NOT_APPROVED = 'Only a client-approved timesheet can be reversed.';
const BILLED = (number: string) =>
  `Staffing invoice ${number} already bills this month. Void it first, then reverse the approval.`;
const NO_EVIDENCE =
  'Attach the client approval (a PDF, JPG or PNG) before you record it.';
const NO_FILE = 'Choose a file to upload.';
const EMPTY_FILE = 'The file is empty.';
const WRONG_TYPE = 'The file must be a PDF, JPG or PNG.';
const TOO_MANY_FILES = `A timesheet holds at most ${TIMESHEET_EVIDENCE_MAX_FILES} evidence files.`;

function monthOf(row: { month: Date }): string {
  return fromDbDate(row.month).slice(0, 7);
}

/**
 * Approved attendance and timesheets (T-898, F-165, D-309 to D-311): one timesheet per deployment per
 * month. Staff record or import the days (DRAFT), verify them (VERIFIED, every day the deployment runs
 * that month recorded), then record the client's approval with evidence (CLIENT_APPROVED, final). Clients
 * never sign in. Reads follow the deployment's client scope (Owner and Accounts all, a Manager the clients
 * they run, 404 outside); writes are Owner and Manager (a route rule). Every write runs under the client's
 * row lock and each status step writes a change row in the same transaction.
 */
@Injectable()
export class TimesheetsService {
  private readonly logger = new Logger(TimesheetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  async list(
    caller: Caller,
    query: ListTimesheetsQuery,
  ): Promise<TimesheetPage> {
    const search: Prisma.DeploymentTimesheetWhereInput = query.q
      ? {
          deployment: {
            OR: [
              { user: { name: { contains: query.q, mode: 'insensitive' } } },
              { site: { contains: query.q, mode: 'insensitive' } },
            ],
          },
        }
      : {};
    const where: Prisma.DeploymentTimesheetWhereInput = {
      AND: [
        deploymentTimesheetScope(caller),
        query.month ? { month: toDbDate(`${query.month}-01`) } : {},
        query.clientId ? { deployment: { clientId: query.clientId } } : {},
        query.deploymentId ? { deploymentId: query.deploymentId } : {},
        query.status ? { status: query.status } : {},
        search,
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.deploymentTimesheet.findMany({
        where,
        select: HEAD_SELECT,
        orderBy: [
          { month: 'desc' },
          { deployment: { user: { name: 'asc' } } },
          { id: 'asc' },
        ],
        ...pageArgs(query),
      }),
      this.prisma.deploymentTimesheet.count({ where }),
    ]);
    const counts = await this.dayCounts(rows);
    return {
      items: rows.map((row) => this.head(row, counts.get(row.id) ?? [])),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Deployments that run in `query.month` and have no CLIENT_APPROVED timesheet for it (T-982, D-1103):
   * no timesheet at all, or one still DRAFT or VERIFIED. Same client scope as the timesheets (D-310).
   */
  async missing(
    caller: Caller,
    query: MissingTimesheetsQuery,
  ): Promise<MissingTimesheetPage> {
    if (query.month > indiaDay(new Date()).slice(0, 7)) {
      throw new BadRequestException(FUTURE_MONTH_LIST);
    }
    const first = `${query.month}-01`;
    const month = toDbDate(first);
    const where: Prisma.EmployeeDeploymentWhereInput = {
      AND: [
        employeeDeploymentScope(caller),
        { client: { archivedAt: null } },
        { startsOn: { lte: toDbDate(monthEndOf(first)) } },
        { OR: [{ endsOn: null }, { endsOn: { gte: month } }] },
        { timesheets: { none: { month, status: 'CLIENT_APPROVED' } } },
        query.clientId ? { clientId: query.clientId } : {},
        query.q
          ? {
              OR: [
                { user: { name: { contains: query.q, mode: 'insensitive' } } },
                { site: { contains: query.q, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employeeDeployment.findMany({
        where,
        select: {
          id: true,
          site: true,
          branch: true,
          startsOn: true,
          endsOn: true,
          user: PERSON,
          client: { select: { id: true, code: true, name: true } },
          timesheets: { where: { month }, select: { id: true, status: true } },
        },
        orderBy: [
          { client: { name: 'asc' } },
          { user: { name: 'asc' } },
          { id: 'asc' },
        ],
        ...pageArgs(query),
      }),
      this.prisma.employeeDeployment.count({ where }),
    ]);
    return {
      items: rows.map((row) => {
        const sheet = row.timesheets[0];
        return {
          employee: row.user,
          client: row.client,
          deployment: {
            id: row.id,
            site: row.site,
            branch: row.branch,
            startsOn: fromDbDate(row.startsOn),
            endsOn: fromDbDate(row.endsOn),
          },
          state:
            sheet && sheet.status !== 'CLIENT_APPROVED' ? sheet.status : 'NONE',
          timesheetId: sheet?.id ?? null,
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(caller: Caller, id: string): Promise<TimesheetResponse> {
    const row = await this.prisma.deploymentTimesheet.findFirst({
      where: { AND: [{ id }, deploymentTimesheetScope(caller)] },
      select: DETAIL_SELECT,
    });
    if (!row) throw new NotFoundException(TIMESHEET_NOT_FOUND);
    return this.detail(row);
  }

  async create(
    caller: Caller,
    dto: CreateTimesheetDto,
  ): Promise<TimesheetResponse> {
    const probe = await this.visibleDeployment(caller, dto.deploymentId);
    if (dto.month > indiaDay(new Date()).slice(0, 7)) {
      throw new BadRequestException(FUTURE_MONTH);
    }
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, probe.clientId);
        const deployment = await this.visibleDeployment(
          caller,
          dto.deploymentId,
          tx,
        );
        const expected = deploymentDaysIn(
          dto.month,
          fromDbDate(deployment.startsOn),
          fromDbDate(deployment.endsOn),
        );
        if (expected.length === 0) throw new BadRequestException(NOT_IN_MONTH);
        const row = await tx.deploymentTimesheet.create({
          data: {
            deploymentId: dto.deploymentId,
            month: toDbDate(`${dto.month}-01`),
            createdById: caller.id,
            changes: {
              create: {
                fromStatus: null,
                toStatus: 'DRAFT',
                changedById: caller.id,
              },
            },
          },
          select: { id: true },
        });
        return row.id;
      });
      return await this.get(caller, id);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(ALREADY_EXISTS);
      throw error;
    }
  }

  /** Records or imports days on a draft. A day already there is replaced. */
  async saveDays(
    caller: Caller,
    id: string,
    dto: SaveTimesheetDaysDto,
  ): Promise<TimesheetResponse> {
    const probe = await this.writable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, probe.clientId);
      const row = await this.writable(caller, id, tx);
      this.assertDraft(row.status);
      const allowed = new Set(
        deploymentDaysIn(
          monthOf(row),
          fromDbDate(row.startsOn),
          fromDbDate(row.endsOn),
        ),
      );
      const seen = new Set<string>();
      const today = indiaDay(new Date());
      for (const input of dto.days) {
        if (!allowed.has(input.day)) {
          throw new BadRequestException(
            `${input.day} is outside this month or the deployment's dates.`,
          );
        }
        if (seen.has(input.day)) {
          throw new BadRequestException(`${input.day} is listed twice.`);
        }
        seen.add(input.day);
        if (input.day > today && isWorkedOrAbsence(input.status)) {
          throw new BadRequestException(`${input.day}: ${FUTURE_DAY}`);
        }
        if (input.workedMinutes != null && !isWorkedStatus(input.status)) {
          throw new BadRequestException(
            `${input.day}: worked hours only go with Present or Half day.`,
          );
        }
      }
      for (const input of dto.days) {
        const data = {
          status: input.status,
          workedMinutes: input.workedMinutes ?? null,
          note: input.note ?? null,
        };
        await tx.deploymentTimesheetDay.upsert({
          where: {
            timesheetId_day: { timesheetId: id, day: toDbDate(input.day) },
          },
          create: { timesheetId: id, day: toDbDate(input.day), ...data },
          update: data,
        });
      }
      await tx.deploymentTimesheet.update({ where: { id }, data: {} });
    });
    return this.get(caller, id);
  }

  /** DRAFT to VERIFIED: every day the deployment runs that month is recorded. */
  async verify(
    caller: Caller,
    id: string,
    dto: VerifyTimesheetDto,
  ): Promise<TimesheetResponse> {
    const probe = await this.writable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, probe.clientId);
      const row = await this.writable(caller, id, tx);
      this.assertDraft(row.status);
      const expected = deploymentDaysIn(
        monthOf(row),
        fromDbDate(row.startsOn),
        fromDbDate(row.endsOn),
      );
      if (expected.length === 0) throw new ConflictException(NOT_IN_MONTH);
      if (expected.some((day) => day >= indiaDay(new Date()))) {
        throw new ConflictException(NOT_PAST);
      }
      const recorded = await tx.deploymentTimesheetDay.count({
        where: {
          timesheetId: id,
          day: { in: expected.map((day) => toDbDate(day)) },
        },
      });
      const missing = expected.length - recorded;
      if (missing > 0) {
        throw new ConflictException(
          `${missing} ${missing === 1 ? 'day is' : 'days are'} not recorded yet. Record every day before you verify.`,
        );
      }
      await tx.deploymentTimesheet.update({
        where: { id },
        data: {
          status: 'VERIFIED',
          verifiedAt: new Date(),
          verifiedById: caller.id,
        },
      });
      await this.step(tx, id, 'DRAFT', 'VERIFIED', caller.id, dto.note ?? null);
    });
    return this.get(caller, id);
  }

  /** VERIFIED back to DRAFT, with a reason, so the days can be corrected. */
  async reopen(
    caller: Caller,
    id: string,
    dto: ReopenTimesheetDto,
  ): Promise<TimesheetResponse> {
    const probe = await this.writable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, probe.clientId);
      const row = await this.writable(caller, id, tx);
      this.assertVerified(row.status);
      await tx.deploymentTimesheet.update({
        where: { id },
        data: { status: 'DRAFT', verifiedAt: null, verifiedById: null },
      });
      await this.step(tx, id, 'VERIFIED', 'DRAFT', caller.id, dto.note);
    });
    return this.get(caller, id);
  }

  /** Stores one evidence file on a verified timesheet. */
  async uploadEvidence(
    caller: Caller,
    id: string,
    file: UploadedDocument | undefined,
  ): Promise<TimesheetEvidenceFile> {
    const probe = await this.writable(caller, id);
    this.assertVerified(probe.status);
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    if (file.size > EMPLOYEE_DOCUMENT_MAX_BYTES) {
      throw new BadRequestException(DOCUMENT_TOO_LARGE);
    }
    const type = documentType(file);
    if (!type) throw new BadRequestException(WRONG_TYPE);

    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, probe.clientId);
        const locked = await this.writable(caller, id, tx);
        this.assertVerified(locked.status);
        const held = await tx.deploymentTimesheetEvidence.count({
          where: { timesheetId: id },
        });
        if (held >= TIMESHEET_EVIDENCE_MAX_FILES) {
          throw new ConflictException(TOO_MANY_FILES);
        }
        await this.limits.assertWithin(
          tx,
          caller.agencyId,
          'STORAGE_BYTES',
          file.size,
        );
        return tx.deploymentTimesheetEvidence.create({
          data: {
            timesheetId: id,
            key,
            fileName: storedFileName(
              file.originalname,
              type.extension,
              'approval',
            ),
            mimeType: type.mimeType,
            sizeBytes: file.size,
            uploadedById: caller.id,
          },
          select: {
            id: true,
            fileName: true,
            mimeType: true,
            sizeBytes: true,
            createdAt: true,
          },
        });
      });
      return { ...row, createdAt: row.createdAt.toISOString() };
    } catch (error) {
      // No row points at the file, so it would be an orphan. A failed cleanup must not replace the real error.
      await this.storage.remove(key).catch((removeError: unknown) => {
        this.logger.error(
          `Timesheet evidence file ${key} was not removed: ${removeError instanceof Error ? removeError.name : 'unknown error'}.`,
        );
      });
      throw error;
    }
  }

  async downloadEvidence(
    caller: Caller,
    id: string,
    evidenceId: string,
  ): Promise<StoredFile> {
    const row = await this.prisma.deploymentTimesheetEvidence.findFirst({
      where: {
        id: evidenceId,
        timesheetId: id,
        timesheet: deploymentTimesheetScope(caller),
      },
      select: { id: true, key: true, fileName: true, mimeType: true },
    });
    if (!row) throw new NotFoundException(EVIDENCE_NOT_FOUND);
    if (!isDocumentMimeType(row.mimeType)) {
      throw new Error(`Timesheet evidence ${row.id} has an unknown type.`);
    }
    const file = await this.storage.read(row.key);
    if (!file) {
      this.logger.error(`Timesheet evidence file missing for ${row.id}.`);
      throw new NotFoundException(EVIDENCE_NOT_FOUND);
    }
    return {
      stream: file.stream,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: file.size,
    };
  }

  /** VERIFIED to CLIENT_APPROVED. Needs evidence. Final. */
  async approve(
    caller: Caller,
    id: string,
    dto: ApproveTimesheetDto,
  ): Promise<TimesheetResponse> {
    const probe = await this.writable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, probe.clientId);
      const row = await this.writable(caller, id, tx);
      this.assertVerified(row.status);
      const today = indiaDay(new Date());
      if (dto.approvedOn > today) {
        throw new BadRequestException(
          'The approval date cannot be in the future.',
        );
      }
      if (dto.approvedOn < `${monthOf(row)}-01`) {
        throw new BadRequestException(
          'The approval date cannot be before the timesheet month.',
        );
      }
      const files = await tx.deploymentTimesheetEvidence.count({
        where: { timesheetId: id },
      });
      if (files === 0) throw new BadRequestException(NO_EVIDENCE);
      await tx.deploymentTimesheet.update({
        where: { id },
        data: {
          status: 'CLIENT_APPROVED',
          approverName: dto.approverName,
          approvedOn: toDbDate(dto.approvedOn),
          approvedNote: dto.note ?? null,
          clientApprovedAt: new Date(),
          clientApprovedById: caller.id,
        },
      });
      await this.step(
        tx,
        id,
        'VERIFIED',
        'CLIENT_APPROVED',
        caller.id,
        `Approved by ${dto.approverName} on ${dto.approvedOn}${dto.note ? `. ${dto.note}` : ''}`,
      );
    });
    return this.get(caller, id);
  }

  /**
   * CLIENT_APPROVED back to VERIFIED, with a reason (T-981, D-1130). The approval fields are cleared and the evidence stays,
   * so a corrected timesheet is approved again. Refused while a live staffing invoice bills the client's month.
   */
  async reverseApproval(
    caller: Caller,
    id: string,
    dto: ReverseTimesheetApprovalDto,
  ): Promise<TimesheetResponse> {
    const probe = await this.writable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, probe.clientId);
      const row = await this.writable(caller, id, tx);
      if (row.status !== 'CLIENT_APPROVED') {
        throw new ConflictException(NOT_APPROVED);
      }
      const invoice = await tx.invoice.findFirst({
        where: {
          clientId: row.clientId,
          kind: 'STAFFING',
          status: 'ISSUED',
          billingMonth: row.month,
        },
        select: { number: true },
      });
      if (invoice) throw new ConflictException(BILLED(invoice.number));
      await tx.deploymentTimesheet.update({
        where: { id },
        data: {
          status: 'VERIFIED',
          approverName: null,
          approvedOn: null,
          approvedNote: null,
          clientApprovedAt: null,
          clientApprovedById: null,
        },
      });
      await this.step(
        tx,
        id,
        'CLIENT_APPROVED',
        'VERIFIED',
        caller.id,
        `Approval reversed: ${dto.note}`,
      );
    });
    return this.get(caller, id);
  }

  private step(
    tx: Prisma.TransactionClient,
    timesheetId: string,
    fromStatus: TimesheetStatus,
    toStatus: TimesheetStatus,
    changedById: string,
    note: string | null,
  ) {
    return tx.deploymentTimesheetChange.create({
      data: { timesheetId, fromStatus, toStatus, changedById, note },
    });
  }

  private assertDraft(status: TimesheetStatus) {
    if (status !== 'DRAFT') throw new ConflictException(NOT_DRAFT);
  }

  private assertVerified(status: TimesheetStatus) {
    if (status !== 'VERIFIED') throw new ConflictException(NOT_VERIFIED);
  }

  /** Per timesheet, the days inside the deployment's window grouped by status (a date edit can strand others). */
  private async dayCounts(rows: HeadRow[]): Promise<Map<string, DayCount[]>> {
    const out = new Map<string, DayCount[]>();
    const windows = rows.flatMap((row) => {
      const days = this.expected(row);
      const first = days[0];
      const last = days[days.length - 1];
      return first === undefined || last === undefined
        ? []
        : [
            {
              timesheetId: row.id,
              day: { gte: toDbDate(first), lte: toDbDate(last) },
            },
          ];
    });
    if (windows.length === 0) return out;
    const groups = await this.prisma.deploymentTimesheetDay.groupBy({
      by: ['timesheetId', 'status'],
      where: { OR: windows },
      _count: { _all: true },
      _sum: { workedMinutes: true },
    });
    for (const g of groups) {
      const list = out.get(g.timesheetId) ?? [];
      list.push({
        status: g.status,
        count: g._count._all,
        workedMinutes: g._sum.workedMinutes ?? 0,
      });
      out.set(g.timesheetId, list);
    }
    return out;
  }

  /** The days the deployment runs in the timesheet's month. */
  private expected(row: HeadRow): string[] {
    return deploymentDaysIn(
      monthOf(row),
      fromDbDate(row.deployment.startsOn),
      fromDbDate(row.deployment.endsOn),
    );
  }

  private head(row: HeadRow, counts: DayCount[]): TimesheetSummaryRow {
    const { deployment } = row;
    const startsOn = fromDbDate(deployment.startsOn);
    const endsOn = fromDbDate(deployment.endsOn);
    const expected = this.expected(row).length;
    return {
      id: row.id,
      month: monthOf(row),
      status: row.status,
      employee: deployment.user,
      client: deployment.client,
      deployment: {
        id: deployment.id,
        site: deployment.site,
        branch: deployment.branch,
        startsOn,
        endsOn,
      },
      summary: summarize(counts, expected),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async detail(row: DetailRow): Promise<TimesheetResponse> {
    const window = new Set(this.expected(row));
    const days = row.days.filter((d) => window.has(fromDbDate(d.day)));
    const counts = new Map<TimesheetDayStatus, DayCount>();
    for (const d of days) {
      const c = counts.get(d.status) ?? {
        status: d.status,
        count: 0,
        workedMinutes: 0,
      };
      c.count += 1;
      c.workedMinutes += d.workedMinutes ?? 0;
      counts.set(d.status, c);
    }
    const head = this.head(row, [...counts.values()]);
    return {
      ...head,
      days: days.map((d) => ({ ...d, day: fromDbDate(d.day) })),
      verification:
        row.verifiedAt && row.verifiedBy
          ? { at: row.verifiedAt.toISOString(), by: row.verifiedBy }
          : null,
      approval:
        row.approverName &&
        row.approvedOn &&
        row.clientApprovedAt &&
        row.clientApprovedBy
          ? {
              approverName: row.approverName,
              approvedOn: fromDbDate(row.approvedOn),
              note: row.approvedNote,
              recordedAt: row.clientApprovedAt.toISOString(),
              recordedBy: row.clientApprovedBy,
            }
          : null,
      evidence: row.evidence.map((e) => ({
        ...e,
        createdAt: e.createdAt.toISOString(),
      })),
      changes: row.changes.map((c) => ({
        ...c,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }

  /** A deployment of an active client in the caller's scope, or 404. */
  private async visibleDeployment(
    caller: Caller,
    deploymentId: string,
    db: Pick<Prisma.TransactionClient, 'employeeDeployment'> = this.prisma,
  ) {
    const row = await db.employeeDeployment.findFirst({
      where: {
        AND: [
          { id: deploymentId },
          { client: { archivedAt: null } },
          employeeDeploymentScope(caller),
        ],
      },
      select: { id: true, clientId: true, startsOn: true, endsOn: true },
    });
    if (!row) throw new NotFoundException(DEPLOYMENT_NOT_FOUND);
    return row;
  }

  /** A timesheet of an active client in the caller's scope, or 404. Its status is the caller's to check. */
  private async writable(
    caller: Caller,
    id: string,
    db: Pick<Prisma.TransactionClient, 'deploymentTimesheet'> = this.prisma,
  ) {
    const row = await db.deploymentTimesheet.findFirst({
      where: {
        AND: [
          { id },
          { deployment: { client: { archivedAt: null } } },
          deploymentTimesheetScope(caller),
        ],
      },
      select: {
        status: true,
        month: true,
        deployment: {
          select: { clientId: true, startsOn: true, endsOn: true },
        },
      },
    });
    if (!row) throw new NotFoundException(TIMESHEET_NOT_FOUND);
    const { deployment, ...rest } = row;
    return { ...rest, ...deployment };
  }
}

function isWorkedStatus(status: TimesheetDayStatus): boolean {
  return (TIMESHEET_WORKED_STATUSES as readonly string[]).includes(status);
}

/** Statuses that say what a person did (not a planned off day), so they need the day to have come. */
function isWorkedOrAbsence(status: TimesheetDayStatus): boolean {
  return status !== 'HOLIDAY' && status !== 'WEEK_OFF';
}
