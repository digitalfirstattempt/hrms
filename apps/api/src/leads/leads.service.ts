import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { CandidatesService } from '../candidates/candidates.service.js';
import type { CreateCandidateDto } from '../candidates/dto/create-candidate.dto.js';
import { normalizePhone } from '../candidates/phone.js';
import { leadScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateLeadDto } from './dto/create-lead.dto.js';
import type { LeadPage, LeadResponse } from './dto/lead.response.js';
import type { ListLeadsQuery } from './dto/list-leads.query.js';
import type { UpdateLeadDto } from './dto/update-lead.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

const NOT_FOUND = 'This lead was not found.';
export const LEAD_PHONE_TAKEN = 'A lead with this phone number already exists.';
export const ALREADY_CONVERTED =
  'This lead is already a candidate. Edit the candidate instead.';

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
  };
}

/**
 * Leads, the sourcing inbox (T-306, D-031). Every read and write is limited to `leadScope`;
 * writes also to leads that are not archived. Anything else is 404. A lead's phone is unique
 * across all leads (409). Converting creates the candidate through `CandidatesService.create`
 * (phone and email duplicate check, D-025) and links it to the lead in the same transaction.
 */
@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly candidates: CandidatesService,
  ) {}

  /** Leads in the caller's scope, newest first. Archived ones are left out. */
  async list(caller: Caller, query: ListLeadsQuery): Promise<LeadPage> {
    const filters: Prisma.LeadWhereInput[] = [
      leadScope(caller),
      { archivedAt: null },
    ];
    if (query.source) filters.push({ source: query.source });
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
    await this.assertPhoneFree(dto.phone);
    try {
      const row = await this.prisma.lead.create({
        data: { ...dto, ownerId: caller.id },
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
    await this.assertPhoneFree(dto.phone, id);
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

  /** Archives a lead (never deletes), open or converted. Its candidate, if any, stays. */
  async archive(caller: Caller, id: string): Promise<LeadResponse> {
    await this.findInScope(caller, id);
    const row = await this.prisma.lead.update({
      where: { id },
      data: { archivedAt: new Date() },
      select: LEAD_SELECT,
    });
    return toResponse(row);
  }

  /**
   * Turns an open lead into a candidate owned by the caller (`candidateFromLead`). The lead row
   * is locked first, so two conversions can't both run; a phone or email that already belongs
   * to a candidate is 409 with the candidates module's sentence, and nothing is written.
   */
  async convert(caller: Caller, id: string): Promise<LeadResponse> {
    await this.findInScope(caller, id);
    return this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE.
      const [locked] = await tx.$queryRaw<{ candidateId: string | null }[]>`
        SELECT "candidateId" FROM "leads"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!locked) throw new NotFoundException(NOT_FOUND);
      if (locked.candidateId) throw new ConflictException(ALREADY_CONVERTED);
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
        },
      });
      const candidate = await this.candidates.create(
        caller,
        candidateFromLead(lead),
        tx,
      );
      const row = await tx.lead.update({
        where: { id },
        data: {
          candidateId: candidate.id,
          convertedAt: new Date(),
          convertedById: caller.id,
        },
        select: LEAD_SELECT,
      });
      return toResponse(row);
    });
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

  /** 409 when another lead (any scope, archived or not) has this phone number. */
  private async assertPhoneFree(phone: string | undefined, exceptId?: string) {
    if (!phone) return;
    const taken = await this.prisma.lead.findFirst({
      where: { phone, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (taken) throw new ConflictException(LEAD_PHONE_TAKEN);
  }
}
