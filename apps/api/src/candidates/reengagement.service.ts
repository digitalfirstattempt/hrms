import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { REENGAGE_COOLDOWN_DAYS } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertCandidateVisible, NO_CANDIDATE } from './candidate-visible.js';
import type {
  CandidateContactPage,
  CandidateContactResponse,
} from './dto/candidate-contact.response.js';
import type { CreateCandidateContactDto } from './dto/create-candidate-contact.dto.js';
import type { ListReengagementQuery } from './dto/list-reengagement.query.js';
import type { ReengagementPage } from './dto/reengagement.response.js';
import { contactBlock, reengagementWhere } from './reengagement.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

const CONTACT_SELECT = {
  id: true,
  channel: true,
  outcome: true,
  note: true,
  createdAt: true,
  contactedBy: { select: { id: true, name: true } },
} satisfies Prisma.CandidateContactSelect;

type ContactRow = Prisma.CandidateContactGetPayload<{
  select: typeof CONTACT_SELECT;
}>;

function toContact(row: ContactRow): CandidateContactResponse {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

const ITEM_SELECT = {
  id: true,
  code: true,
  name: true,
  phone: true,
  email: true,
  currentCompany: true,
  currentLocation: true,
  experienceMonths: true,
  noticePeriodDays: true,
  owner: { select: { id: true, name: true } },
  submissions: {
    where: { archivedAt: null, requirement: { archivedAt: null } },
    orderBy: { updatedAt: 'desc' },
    take: 1,
    select: {
      stage: true,
      updatedAt: true,
      rejectionReason: { select: { label: true } },
      requirement: {
        select: { title: true, client: { select: { name: true } } },
      },
    },
  },
  contacts: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: CONTACT_SELECT,
  },
  _count: { select: { contacts: true } },
} satisfies Prisma.CandidateSelect;

const DAY_FORMAT = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

/**
 * Candidate re-engagement (T-843, F-110, D-183 to D-185): the list of past candidates worth another
 * call, and the log of each attempt to reach them. Rows follow `candidateScope`, so out of scope is
 * 404 and Accounts never gets here (the controller refuses the role). Nothing is sent from the app.
 * A log row is who, when, how and what came of it; it is never edited or deleted. A new row is
 * refused while an earlier contact blocks it (`contactBlock`), checked under a lock on the
 * candidate so two people cannot both slip through.
 */
@Injectable()
export class ReengagementService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListReengagementQuery,
  ): Promise<ReengagementPage> {
    const now = new Date();
    const where = reengagementWhere(caller, query, now);
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.candidate.findMany({
          where,
          select: ITEM_SELECT,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        this.prisma.candidate.count({ where }),
      ],
      READ_TRANSACTION,
    );
    const blocked = rows.length
      ? await this.prisma.candidateContact.findMany({
          where: {
            candidateId: { in: rows.map((r) => r.id) },
            ...contactBlock(now),
          },
          select: { candidateId: true },
          distinct: ['candidateId'],
        })
      : [];
    const blockedIds = new Set(blocked.map((b) => b.candidateId));
    return {
      items: rows.map(({ submissions, contacts, _count, ...candidate }) => {
        const [last] = submissions;
        const [contact] = contacts;
        return {
          ...candidate,
          lastSubmission: last
            ? {
                requirementTitle: last.requirement.title,
                clientName: last.requirement.client.name,
                stage: last.stage,
                rejectionReason: last.rejectionReason?.label ?? null,
                updatedAt: last.updatedAt.toISOString(),
              }
            : null,
          lastContact: contact
            ? {
                channel: contact.channel,
                outcome: contact.outcome,
                contactedBy: contact.contactedBy,
                createdAt: contact.createdAt.toISOString(),
              }
            : null,
          contactCount: _count.contacts,
          canContact: !blockedIds.has(candidate.id),
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The candidate's contact log, newest first. Reading works for an archived candidate. */
  async contacts(
    caller: Caller,
    candidateId: string,
    query: PaginationQuery,
  ): Promise<CandidateContactPage> {
    await assertCandidateVisible(this.prisma, caller, candidateId, false);
    const where = { candidateId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.candidateContact.findMany({
        where,
        select: CONTACT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidateContact.count({ where }),
    ]);
    return {
      items: rows.map(toContact),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Logs one contact as the caller. 409 while an earlier contact blocks it. */
  async log(
    caller: Caller,
    candidateId: string,
    dto: CreateCandidateContactDto,
  ): Promise<CandidateContactResponse> {
    await assertCandidateVisible(this.prisma, caller, candidateId, true);
    const row = await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. Two logs for one candidate wait for each other.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "candidates"
        WHERE "id" = ${candidateId} AND "archivedAt" IS NULL FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException(NO_CANDIDATE);
      const blocking = await tx.candidateContact.findFirst({
        where: { candidateId, ...contactBlock(new Date()) },
        orderBy: { createdAt: 'desc' },
        select: {
          outcome: true,
          createdAt: true,
          contactedBy: { select: { name: true } },
        },
      });
      if (blocking) {
        throw new ConflictException(
          blocking.outcome === 'DO_NOT_CONTACT'
            ? `This candidate was marked do not contact by ${blocking.contactedBy.name} on ${DAY_FORMAT.format(blocking.createdAt)}.`
            : `${blocking.contactedBy.name} contacted this candidate on ${DAY_FORMAT.format(blocking.createdAt)}. Wait ${REENGAGE_COOLDOWN_DAYS} days after a contact, unless it ended in no response or call back later.`,
        );
      }
      return tx.candidateContact.create({
        data: {
          candidateId,
          contactedById: caller.id,
          channel: dto.channel,
          outcome: dto.outcome,
          note: dto.note ?? null,
        },
        select: CONTACT_SELECT,
      });
    });
    return toContact(row);
  }
}
