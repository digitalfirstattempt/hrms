import { randomUUID } from 'node:crypto';
import {
  candidateSourceOfLead,
  LEAD_SOURCE_LABEL,
  LEAD_SOURCES,
  type LeadSource,
} from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  CANDIDATE_DUPLICATE,
  CandidatesService,
  createdFilters,
} from '../candidates/candidates.service.js';
import {
  answerBlock,
  blockReason,
} from '../candidates/reengagement.service.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import type { CreateCandidateDto } from '../candidates/dto/create-candidate.dto.js';
import { inAgency } from '../common/agency.js';
import { normalizePhone, PHONE_MESSAGE } from '@fa/shared';
import { candidateWriteScope, leadScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { reportWindow } from '../reports/report-metrics.js';
import {
  CANDIDATE_INCOMPLETE,
  SubmissionsService,
} from '../submissions/submissions.service.js';
import type { AssignLeadDto } from './dto/assign-lead.dto.js';
import { CreateLeadDto } from './dto/create-lead.dto.js';
import type { LeadAssignResponse } from './dto/lead-assign.response.js';
import type {
  LeadImportRejected,
  LeadImportResponse,
} from './dto/lead-import.response.js';
import type { LeadChannelsQuery } from './dto/lead-channels.query.js';
import type { LeadChannelsResponse } from './dto/lead-channels.response.js';
import type { LeadPage, LeadResponse } from './dto/lead.response.js';
import { channelPerformance } from './lead-channels.js';
import type { ListLeadsQuery } from './dto/list-leads.query.js';
import type { UpdateLeadDto } from './dto/update-lead.dto.js';
import { LeadCsvError, type LeadCsvRow, parseLeadCsv } from './lead-csv.js';

/** The part of a multer upload the import reads (memory storage). */
export type UploadedCsv = {
  originalname: string;
  size: number;
  buffer: Buffer;
};

export const LEAD_IMPORT_NO_FILE = 'Choose a CSV file to import.';

const SOURCE_BY_TEXT = new Map<string, LeadSource>(
  LEAD_SOURCES.flatMap((source) => [
    [source.toLowerCase(), source] as const,
    [LEAD_SOURCE_LABEL[source].toLowerCase(), source] as const,
  ]),
);
const SOURCE_MESSAGE = `Source must be one of: ${LEAD_SOURCES.map((s) => LEAD_SOURCE_LABEL[s]).join(', ')}.`;

/** A source cell as its enum value: the value or its label, ignoring case; else `null`. */
export function sourceFromCell(cell: string): LeadSource | null {
  return SOURCE_BY_TEXT.get(cell.trim().toLowerCase()) ?? null;
}

type ParsedRow = { row: LeadCsvRow; dto: CreateLeadDto };

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOT_FOUND = 'This lead was not found.';
export const LEAD_PHONE_TAKEN = 'A lead with this phone number already exists.';
export const ALREADY_CONVERTED =
  'This lead is already a candidate. Edit the candidate instead.';
/**
 * A refusal for a missing candidate detail, worded for a lead (T-2507c): the candidate this assign made is rolled back, so
 * there is no candidate to fill it in on yet. Any other error is returned as it is.
 */
function leadIncomplete(error: unknown): unknown {
  if (!(error instanceof BadRequestException)) return error;
  const body = error.getResponse();
  if (
    typeof body !== 'object' ||
    !('code' in body) ||
    body.code !== CANDIDATE_INCOMPLETE
  ) {
    return error;
  }
  return new BadRequestException({
    ...body,
    message: `${error.message} Convert this lead to a candidate first, then fill it in there.`,
  });
}

/** The note on the first stage-log row of a submission made by assigning a lead. */
export const ASSIGNED_FROM_LEAD = 'Assigned from the lead bank.';

/** The fields of `LeadResponse`. Every role that may see a lead sees all of them. */
const LEAD_SELECT = {
  id: true,
  name: true,
  phone: true,
  email: true,
  source: true,
  skills: true,
  experienceMonths: true,
  location: true,
  notes: true,
  owner: { select: PERSON_SELECT },
  candidate: { select: { id: true, code: true } },
  convertedAt: true,
  convertedBy: { select: PERSON_SELECT },
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.LeadSelect;

type LeadRow = Prisma.LeadGetPayload<{ select: typeof LEAD_SELECT }>;

function toResponse(row: LeadRow): LeadResponse {
  return {
    ...row,
    convertedAt: row.convertedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * The `q` filter of the lead list: the name, email, skills or location contain the text (ignoring
 * case); a number-like `q` with 3 or more digits matches phones that contain those digits.
 */
export function leadSearch(q: string): Prisma.LeadWhereInput {
  const contains = { contains: q, mode: 'insensitive' } as const;
  const or: Prisma.LeadWhereInput[] = [
    { name: contains },
    { email: contains },
    { skills: contains },
    { location: contains },
  ];
  // A whole number typed as `+91 98765-43210` is looked up in its stored form.
  const digits = normalizePhone(q) ?? q.replace(/\D/g, '');
  if (digits.length >= 3 && /^[\d\s()+.-]+$/.test(q)) {
    or.push({ phone: { contains: digits } });
  }
  return { OR: or };
}

/** The candidate a lead becomes: its contact details, experience and location; skills go into the notes. */
export function candidateFromLead(lead: {
  name: string;
  phone: string;
  email: string | null;
  skills: string | null;
  experienceMonths: number | null;
  location: string | null;
  notes: string | null;
  source: LeadSource;
}): CreateCandidateDto {
  const notes = [lead.skills && `Skills: ${lead.skills}`, lead.notes]
    .filter(Boolean)
    .join('\n\n');
  return {
    name: lead.name,
    phone: lead.phone,
    email: lead.email,
    experienceMonths: lead.experienceMonths,
    currentLocation: lead.location,
    notes: notes || null,
    source: candidateSourceOfLead(lead.source),
  };
}

/**
 * Leads, the sourcing inbox (T-306, D-031). Every read and write is limited to `leadScope`;
 * writes also to leads that are not archived. Anything else is 404. A lead's phone is unique
 * across all leads (409). Converting links the lead to the person already on file when the
 * caller may work on them (`CandidatesService.linkableDuplicate` under `candidateWriteScope`,
 * T-2488, D-22488; assign too, T-2488a, D-22504), else creates the candidate through `CandidatesService.create`, in the same
 * transaction; any other phone or email match is 409.
 */
@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly candidates: CandidatesService,
    private readonly submissions: SubmissionsService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  /** Leads in the caller's scope, newest first. Archived ones are left out. */
  async list(caller: Caller, query: ListLeadsQuery): Promise<LeadPage> {
    const filters: Prisma.LeadWhereInput[] = [
      leadScope(caller),
      { archivedAt: null },
    ];
    if (query.source) filters.push({ source: query.source });
    filters.push(...createdFilters(query.createdFrom, query.createdTo));
    if (query.status === 'OPEN') filters.push({ candidateId: null });
    if (query.status === 'CONVERTED') {
      filters.push({ candidateId: { not: null } });
    }
    if (query.q) filters.push(leadSearch(query.q));
    const where: Prisma.LeadWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.lead.findMany({
        where,
        select: LEAD_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.lead.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Per-channel counts over a window (`channelPerformance`, T-771, D-102), in one read transaction. */
  async channels(
    caller: Caller,
    query: LeadChannelsQuery,
    now = new Date(),
  ): Promise<LeadChannelsResponse> {
    const range = reportWindow(query, now);
    const body = await this.prisma.$transaction(
      (db) => channelPerformance(db, caller, range),
      READ_TRANSACTION,
    );
    return { ...range, ...body };
  }

  /** One lead in the caller's scope, archived or not; 404 otherwise. */
  async findOne(caller: Caller, id: string): Promise<LeadResponse> {
    const row = await this.prisma.lead.findFirst({
      where: { AND: [{ id }, leadScope(caller)] },
      select: LEAD_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  /** Adds a lead owned by the caller. A phone another lead has is 409. */
  async create(caller: Caller, dto: CreateLeadDto): Promise<LeadResponse> {
    await this.assertPhoneFree(caller, dto.phone);
    try {
      const row = await this.prisma.lead.create({
        data: { ...dto, ownerId: caller.id, agencyId: caller.agencyId },
        select: LEAD_SELECT,
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(LEAD_PHONE_TAKEN);
      }
      throw error;
    }
  }

  /** Edits an open lead in scope. A converted lead is 409; a phone another lead has is 409. */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateLeadDto,
  ): Promise<LeadResponse> {
    const lead = await this.findInScope(caller, id);
    if (lead.candidateId) throw new ConflictException(ALREADY_CONVERTED);
    await this.assertPhoneFree(caller, dto.phone, id);
    try {
      // Only while still open, so an edit can't land after a conversion that raced it.
      const { count } = await this.prisma.lead.updateMany({
        where: { id, candidateId: null, archivedAt: null },
        data: dto,
      });
      if (count === 0) throw new ConflictException(ALREADY_CONVERTED);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(LEAD_PHONE_TAKEN);
      }
      throw error;
    }
    return this.findOne(caller, id);
  }

  /**
   * Archives a lead (never deletes), open or converted. Its candidate, if any, stays. Archived in
   * between (a second archive at once) is a 404, so the first archive's time is never overwritten.
   */
  async archive(caller: Caller, id: string): Promise<LeadResponse> {
    await this.findInScope(caller, id);
    const { count } = await this.prisma.lead.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    const row = await this.prisma.lead.findUniqueOrThrow({
      where: { id },
      select: LEAD_SELECT,
    });
    return toResponse(row);
  }

  /**
   * Turns an open lead into a candidate (`candidateFromLead`). The lead row is locked first, so
   * two conversions can't both run. T-2488 (D-22488, one candidate record whatever the source):
   * when the lead's phone or email is already a candidate the caller may work on
   * (`linkableDuplicate` under `candidateWriteScope`), the lead joins that candidate and the
   * candidate is left as it is (owner, source, fields); the lead's `convertedAt` and
   * `convertedById` stamp is the record of who linked it. No match creates a candidate owned by
   * the caller. A match the caller may only read, outside the scope, archived, split over two
   * candidates or already the candidate of another lead is 409 `CANDIDATE_DUPLICATE`, and
   * nothing is written. A match marked do not contact, or in the cool-down after someone else's
   * contact, is 409 with that sentence (`answerBlock`, T-2527, D-22523 line 5); a live pipeline
   * alone does not stop a convert. Only a created candidate announces `candidate.created`.
   */
  async convert(caller: Caller, id: string): Promise<LeadResponse> {
    await this.findInScope(caller, id);
    const { lead, converted } = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockActiveLead(tx, id);
      if (locked.candidateId) throw new ConflictException(ALREADY_CONVERTED);
      const converted = await this.convertLocked(caller, tx, id);
      return { lead: await this.readLead(tx, id), converted };
    });
    // After the commit (T-989): a failed queue never undoes the conversion.
    if (converted.created) {
      await this.announceCandidate(converted.candidateId, caller.agencyId);
    }
    return lead;
  }

  /**
   * Puts a lead forward for a requirement (T-309, D-054) in one transaction: an open lead is
   * converted first (as `convert`), then its candidate gets a submission at `INTERESTED` owned
   * by the caller, with the first stage-log row (`SubmissionsService.create`). A lead converted
   * earlier is assigned through its existing candidate. The requirement must be open and in the
   * caller's scope (400), the candidate the caller's to put forward (400), and a second
   * submission for the same pair is 409. Any refusal rolls everything back, so a failed assign
   * never leaves the lead converted. A phone or email match the caller may work on is linked as
   * in `convert` (T-2488a, D-22504), after the re-engagement check (`blockReason`, 409): someone
   * marked do not contact, cooling down or in a live pipeline (called or not: assign logs no
   * contact, T-2548) is not put forward this way. A
   * lead converted earlier is not checked again.
   */
  async assign(
    caller: Caller,
    id: string,
    dto: AssignLeadDto,
  ): Promise<LeadAssignResponse> {
    await this.findInScope(caller, id);
    const { result, created } = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockActiveLead(tx, id);
      let created: string | null = null;
      let candidateId = locked.candidateId;
      if (!candidateId) {
        const converted = await this.convertLocked(caller, tx, id, {
          putForward: true,
        });
        candidateId = converted.candidateId;
        if (converted.created) created = candidateId;
      }
      const submission = await this.submissions
        .create(
          caller,
          { candidateId, requirementId: dto.requirementId },
          tx,
          ASSIGNED_FROM_LEAD,
        )
        .catch((error: unknown) => {
          throw created ? leadIncomplete(error) : error;
        });
      return {
        result: { lead: await this.readLead(tx, id), submission },
        created,
      };
    });
    // Only a candidate this call created is announced, and only after the commit (T-989).
    if (created) {
      await this.announceCandidate(created, caller.agencyId);
    }
    return result;
  }

  /** Queues `candidate.created` after a commit; a failure is logged (error name only) and never fails the request. */
  private async announceCandidate(
    candidateId: string,
    agencyId: string,
  ): Promise<void> {
    try {
      await this.webhooks.emit('candidate.created', { candidateId }, agencyId);
    } catch (error) {
      this.logger.error(
        `candidate.created webhook not queued: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }

  /**
   * Adds the good rows of a CSV file as leads owned by the caller (T-308, D-034) and reports the
   * rest. A row is refused for an invalid field, a phone another lead has (any scope, archived
   * too) or a phone an earlier row of the same file has. The file as a whole is 400 when it
   * isn't readable CSV, lacks a required column or has too many rows. Rows are inserted in one
   * transaction with `skipDuplicates`; a phone another request adds in the meantime is read back
   * as missing and reported like any other taken phone.
   */
  async importCsv(
    caller: Caller,
    file: UploadedCsv | undefined,
  ): Promise<LeadImportResponse> {
    if (!file) throw new BadRequestException(LEAD_IMPORT_NO_FILE);
    let rows: LeadCsvRow[];
    try {
      rows = parseLeadCsv(file.buffer);
    } catch (error) {
      if (error instanceof LeadCsvError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    const rejected: LeadImportRejected[] = [];
    const reject = (
      row: LeadCsvRow,
      reason: string,
      code?: LeadImportRejected['code'],
    ) =>
      rejected.push({
        row: row.line,
        name: row.cells.name,
        phone: row.rawPhone,
        reason,
        ...(code ? { code } : {}),
      });

    const valid: ParsedRow[] = [];
    const firstLineOfPhone = new Map<string, number>();
    for (const row of rows) {
      const parsed = await this.validateRow(row);
      if ('reason' in parsed) {
        reject(row, parsed.reason, parsed.code);
        continue;
      }
      const firstLine = firstLineOfPhone.get(parsed.dto.phone);
      if (firstLine !== undefined) {
        reject(
          row,
          `This phone number is already on row ${firstLine} of this file.`,
          'PHONE_TAKEN',
        );
        continue;
      }
      firstLineOfPhone.set(parsed.dto.phone, row.line);
      valid.push(parsed);
    }

    const existing = await this.prisma.lead.findMany({
      where: {
        ...inAgency(caller),
        phone: { in: [...firstLineOfPhone.keys()] },
      },
      select: { phone: true },
    });
    const taken = new Set(existing.map((lead) => lead.phone));
    const fresh: (ParsedRow & { id: string })[] = [];
    for (const item of valid) {
      if (taken.has(item.dto.phone)) {
        reject(item.row, LEAD_PHONE_TAKEN, 'PHONE_TAKEN');
      } else {
        fresh.push({ ...item, id: randomUUID() });
      }
    }

    let imported = 0;
    if (fresh.length > 0) {
      const savedIds = await this.prisma.$transaction(async (tx) => {
        await tx.lead.createMany({
          data: fresh.map(({ id, dto }) => ({
            ...dto,
            id,
            ownerId: caller.id,
            agencyId: caller.agencyId,
          })),
          skipDuplicates: true,
        });
        const saved = await tx.lead.findMany({
          where: { id: { in: fresh.map((item) => item.id) } },
          select: { id: true },
        });
        return new Set(saved.map((lead) => lead.id));
      });
      for (const item of fresh) {
        if (savedIds.has(item.id)) imported += 1;
        else reject(item.row, LEAD_PHONE_TAKEN, 'PHONE_TAKEN');
      }
    }
    rejected.sort((a, b) => a.row - b.row);
    return { imported, rejected };
  }

  /** One file row through `CreateLeadDto`; the first problem becomes the reason. */
  private async validateRow(
    row: LeadCsvRow,
  ): Promise<
    | { row: LeadCsvRow; dto: CreateLeadDto }
    | { reason: string; code?: LeadImportRejected['code'] }
  > {
    const { cells } = row;
    const source = sourceFromCell(cells.source);
    if (!source) {
      return {
        reason: cells.source
          ? `"${cells.source}" is not a known source. ${SOURCE_MESSAGE}`
          : `The source is empty. ${SOURCE_MESSAGE}`,
      };
    }
    const dto = plainToInstance(CreateLeadDto, {
      name: cells.name,
      phone: cells.phone,
      source,
      email: cells.email,
      skills: cells.skills,
      experienceMonths:
        cells.experience_months === ''
          ? undefined
          : Number(cells.experience_months),
      location: cells.location,
      notes: cells.notes,
    });
    const errors = await validate(dto);
    if (errors.length === 0) return { row, dto };
    const [first] = errors;
    const reason =
      first.constraints?.isInt ??
      Object.values(first.constraints ?? {})[0] ??
      'This row has a value that is not valid.';
    return {
      reason,
      ...(first.property === 'phone' && reason === PHONE_MESSAGE
        ? { code: 'INVALID_PHONE' as const }
        : {}),
    };
  }

  /** Locks an active lead's row (Prisma can't express FOR UPDATE), so two writers can't both convert it. 404 when gone or archived. */
  private async lockActiveLead(tx: Prisma.TransactionClient, id: string) {
    const [locked] = await tx.$queryRaw<{ candidateId: string | null }[]>`
      SELECT "candidateId" FROM "leads"
      WHERE "id" = ${id} AND "archivedAt" IS NULL
      FOR UPDATE`;
    if (!locked) throw new NotFoundException(NOT_FOUND);
    return locked;
  }

  /**
   * Links a locked, open lead to its candidate and returns the candidate's id, and whether this
   * call created it. A match the caller may work on is linked instead of created (T-2488,
   * T-2488a) once it passes the re-engagement check under its row lock, before any write: all of
   * `blockReason` with `putForward` (assign, as job application convert-and-submit, T-2481), its
   * `answerBlock` part alone for a plain convert (T-2527).
   */
  private async convertLocked(
    caller: Caller,
    tx: Prisma.TransactionClient,
    id: string,
    { putForward = false }: { putForward?: boolean } = {},
  ): Promise<{ candidateId: string; created: boolean }> {
    const lead = await tx.lead.findUniqueOrThrow({
      where: { id },
      select: {
        name: true,
        phone: true,
        email: true,
        skills: true,
        experienceMonths: true,
        location: true,
        notes: true,
        source: true,
      },
    });
    const existingId = await this.candidates.linkableDuplicate(
      caller.agencyId,
      lead.phone,
      lead.email,
      candidateWriteScope(caller),
      tx,
    );
    // A candidate belongs to one lead at most (`leads.candidateId` is unique): a match another
    // lead already became is refused before anything is written.
    if (existingId) {
      const other = await tx.lead.findFirst({
        where: { candidateId: existingId },
        select: { id: true },
      });
      if (other) throw new ConflictException(CANDIDATE_DUPLICATE);
      await tx.$executeRaw`SELECT 1 FROM "candidates" WHERE "id" = ${existingId} FOR UPDATE`;
      const now = new Date();
      const reason = putForward
        ? await blockReason(tx, existingId, now, {
            callerId: caller.id,
            outcome: 'INTERESTED',
            // Assign writes no contact, so a candidate on a job is never put on a second one this way (T-2548).
            logged: false,
          })
        : await answerBlock(tx, existingId, now, caller.id);
      if (reason) throw new ConflictException(reason);
    }
    const candidateId =
      existingId ??
      (await this.candidates.create(caller, candidateFromLead(lead), tx)).id;
    try {
      await tx.lead.update({
        where: { id },
        data: {
          candidateId,
          convertedAt: new Date(),
          convertedById: caller.id,
        },
      });
    } catch (error) {
      // Another lead linked the same candidate in the meantime.
      if (isUniqueViolation(error)) {
        throw new ConflictException(CANDIDATE_DUPLICATE);
      }
      throw error;
    }
    return { candidateId, created: existingId === null };
  }

  private async readLead(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<LeadResponse> {
    const row = await tx.lead.findUniqueOrThrow({
      where: { id },
      select: LEAD_SELECT,
    });
    return toResponse(row);
  }

  /** An active lead the caller can see, or 404 (out of scope looks like missing). */
  private async findInScope(caller: Caller, id: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { AND: [{ id }, leadScope(caller), { archivedAt: null }] },
      select: { candidateId: true },
    });
    if (!lead) throw new NotFoundException(NOT_FOUND);
    return lead;
  }

  /** 409 when another lead of the caller's agency (any scope, archived or not) has this phone number. */
  private async assertPhoneFree(
    caller: Caller,
    phone: string | undefined,
    exceptId?: string,
  ) {
    if (!phone) return;
    const taken = await this.prisma.lead.findFirst({
      where: {
        ...inAgency(caller),
        phone,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw new ConflictException(LEAD_PHONE_TAKEN);
  }
}
