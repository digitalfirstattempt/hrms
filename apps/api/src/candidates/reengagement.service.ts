import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CONTACT_OUTCOMES,
  CONTACT_RETRY_OUTCOMES,
  REENGAGE_COOLDOWN_DAYS,
  REENGAGE_MAX_RETRIES,
  type ContactOutcome,
  isApplicationCallStatus,
} from '@fa/shared';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  lockNewestConverted,
  writeCallStatus,
} from '../job-applications/application-call-status.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lastContactOutcome } from '../submissions/interested-gate.js';
import { assertCandidateVisible, NO_CANDIDATE } from './candidate-visible.js';
import type {
  CandidateContactPage,
  CandidateContactResponse,
} from './dto/candidate-contact.response.js';
import type {
  BulkCandidateContactDto,
  BulkContactResponse,
  BulkContactResult,
} from './dto/bulk-candidate-contact.dto.js';
import type { CreateCandidateContactDto } from './dto/create-candidate-contact.dto.js';
import type { ListReengagementQuery } from './dto/list-reengagement.query.js';
import type { ReengagementPage } from './dto/reengagement.response.js';
import type { ReverseCandidateContactDto } from './dto/reverse-candidate-contact.dto.js';
import {
  ACTIVE_DO_NOT_CONTACT,
  coolingDown,
  LIVE_PIPELINE,
  pipelineStopsContact,
} from './contact-rule.js';
import {
  cappedCandidateIds,
  contactBlock,
  reengagementWhere,
} from './reengagement.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const CONTACT_SELECT = {
  id: true,
  channel: true,
  outcome: true,
  note: true,
  createdAt: true,
  contactedBy: { select: { id: true, name: true } },
  reversal: { select: { createdAt: true } },
} satisfies Prisma.CandidateContactSelect;

type ContactRow = Prisma.CandidateContactGetPayload<{
  select: typeof CONTACT_SELECT;
}>;

function toContact({ reversal, ...row }: ContactRow): CandidateContactResponse {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    reversedAt: reversal?.createdAt.toISOString() ?? null,
  };
}

type Db = Pick<PrismaService, 'candidate' | 'candidateContact' | 'submission'>;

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
 * call, and the log of each attempt to reach them. Rows follow `reengagementCandidateScope` and a
 * candidate's log `candidateScope`, so out of scope is 404 and Accounts never gets here (the
 * controller refuses the role). Nothing is sent from the app.
 * A log row is who, when, how and what came of it; it is never edited or deleted. A new row is
 * refused (409, `blockReason`) for a partner agency's candidate, one in a live pipeline whose last
 * contact is Interested, one an earlier contact of someone else blocks or one tried too often without an answer, checked under a
 * lock on the candidate so two people cannot both slip through. The Owner can reverse a
 * do-not-contact with a reversal row of its own; the contact row stays as it was.
 */
@Injectable()
export class ReengagementService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListReengagementQuery,
  ): Promise<ReengagementPage> {
    const now = new Date();
    const capped = await cappedCandidateIds(this.prisma, now);
    const where = reengagementWhere(caller, query, now, capped);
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
    const ids = rows.map((r) => r.id);
    const [blocked, cappedOnPage] = ids.length
      ? await Promise.all([
          this.prisma.candidateContact.findMany({
            where: { candidateId: { in: ids }, ...contactBlock(now) },
            select: { candidateId: true },
            distinct: ['candidateId'],
          }),
          cappedCandidateIds(this.prisma, now, ids),
        ])
      : [[], []];
    const blockedIds = new Set([
      ...blocked.map((b) => b.candidateId),
      ...cappedOnPage,
    ]);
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

  /**
   * The candidate's contact log, newest first, with the outcomes this caller may log now and, when some or all are
   * refused, why. Reading works for an archived candidate.
   */
  async contacts(
    caller: Caller,
    candidateId: string,
    query: PaginationQuery,
  ): Promise<CandidateContactPage> {
    await assertCandidateVisible(this.prisma, caller, candidateId, false);
    const where = { candidateId };
    const now = new Date();
    const [rows, total, hard, cap] = await Promise.all([
      this.prisma.candidateContact.findMany({
        where,
        select: CONTACT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidateContact.count({ where }),
      hardBlock(this.prisma, candidateId, now, { callerId: caller.id }),
      capReason(this.prisma, candidateId, now),
    ]);
    return {
      items: rows.map(toContact),
      total,
      page: query.page,
      pageSize: query.pageSize,
      canContact: hard === null,
      blockedReason: hard ?? cap,
      allowedOutcomes: hard
        ? []
        : [...(cap ? FINAL_OUTCOMES : CONTACT_OUTCOMES)],
    };
  }

  /**
   * Logs one contact as the caller. 409 while `blockReason` finds a reason. One of the four call statuses is also set on
   * the application the candidate was last converted from (T-2542, D-22542), through `writeCallStatus` and never through
   * `setCallStatus`, so it does not come back here as a second contact. That application may be outside the caller's jobs:
   * the write scope on the candidate is what allows the call.
   */
  async log(
    caller: Caller,
    candidateId: string,
    dto: CreateCandidateContactDto,
  ): Promise<CandidateContactResponse> {
    await assertCandidateVisible(this.prisma, caller, candidateId, true);
    const status = isApplicationCallStatus(dto.outcome) ? dto.outcome : null;
    const row = await this.prisma.$transaction(async (tx) => {
      // The application first, then the candidate: the order of a call logged on the application.
      const application = status
        ? await lockNewestConverted(tx, candidateId)
        : null;
      // Row lock: Prisma can't express FOR UPDATE. Two logs for one candidate wait for each other.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "candidates"
        WHERE "id" = ${candidateId} AND "archivedAt" IS NULL FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException(NO_CANDIDATE);
      const reason = await blockReason(tx, candidateId, new Date(), {
        callerId: caller.id,
        outcome: dto.outcome,
      });
      if (reason) throw new ConflictException(reason);
      const contact = await tx.candidateContact.create({
        data: {
          candidateId,
          contactedById: caller.id,
          channel: dto.channel,
          outcome: dto.outcome,
          note: dto.note ?? null,
        },
        select: CONTACT_SELECT,
      });
      if (status && application) {
        await writeCallStatus(tx, caller.id, application.id, application, {
          status,
          note: dto.note ?? null,
        });
      }
      return contact;
    });
    return toContact(row);
  }

  /**
   * Logs the same contact for many candidates (T-2458, D-22458a), one at a time through `log`, so each gets the same
   * scope check (404 outside `candidateWriteScope` or archived), lock and `blockReason` (409) as a single log. A refused
   * candidate is reported with the sentence and does not stop the rest. Repeated ids are logged once.
   */
  async logMany(
    caller: Caller,
    dto: BulkCandidateContactDto,
  ): Promise<BulkContactResponse> {
    const ids = [...new Set(dto.candidateIds)];
    const results: BulkContactResult[] = [];
    for (const candidateId of ids) {
      try {
        await this.log(caller, candidateId, {
          channel: dto.channel,
          outcome: dto.outcome,
          note: dto.note,
        });
        results.push({ candidateId, error: null });
      } catch (error) {
        if (
          !(error instanceof NotFoundException) &&
          !(error instanceof ConflictException)
        ) {
          throw error;
        }
        results.push({ candidateId, error: error.message });
      }
    }
    const logged = results.filter((r) => r.error === null).length;
    return { logged, failed: results.length - logged, results };
  }

  /**
   * The Owner reverses a do-not-contact (Owner-only route). The contact row is not touched: a
   * reversal row records who and why, and the candidate is listable again. 404 for another
   * outcome or an unknown contact, 409 when already reversed.
   */
  async reverse(
    caller: Caller,
    candidateId: string,
    contactId: string,
    dto: ReverseCandidateContactDto,
  ): Promise<CandidateContactResponse> {
    await assertCandidateVisible(this.prisma, caller, candidateId, false);
    const contact = await this.prisma.candidateContact.findFirst({
      where: { id: contactId, candidateId, outcome: 'DO_NOT_CONTACT' },
      select: { id: true, reversal: { select: { id: true } } },
    });
    if (!contact) throw new NotFoundException(NO_CONTACT);
    if (contact.reversal) throw new ConflictException(ALREADY_REVERSED);
    try {
      await this.prisma.candidateContactReversal.create({
        data: { contactId, reversedById: caller.id, reason: dto.reason },
      });
    } catch (error) {
      // Two reversals at once: the unique index on `contactId` lets one through.
      if (isUniqueViolation(error))
        throw new ConflictException(ALREADY_REVERSED);
      throw error;
    }
    const row = await this.prisma.candidateContact.findUniqueOrThrow({
      where: { id: contactId },
      select: CONTACT_SELECT,
    });
    return toContact(row);
  }
}

export const NO_CONTACT = 'This contact was not found.';
export const ALREADY_REVERSED = 'This do-not-contact is already reversed.';

/** Outcomes that end the asking: the candidate answered, so the retry cap never stops one (T-2520). */
export const FINAL_OUTCOMES: readonly ContactOutcome[] =
  CONTACT_OUTCOMES.filter((o) => !isRetryOutcome(o));

function isRetryOutcome(outcome: ContactOutcome): boolean {
  return (CONTACT_RETRY_OUTCOMES as readonly ContactOutcome[]).includes(
    outcome,
  );
}

/** The contact someone wants to log: who, and what came of it. */
export type NewContact = {
  callerId: string | null;
  outcome: ContactOutcome | null;
  /** False when the caller only asks and writes no contact (lead assign): a live pipeline then always stops it (T-2548). */
  logged?: false;
};

/**
 * Why this contact is refused now, or null when it is allowed (D-184, D-185, amended by T-2520, D-22520): the candidate is
 * archived, belongs to a partner agency, has a live submission outside Dropped and Interested as the last contact (T-2548,
 * D-22548: with any other last contact, or none, the calls on that job are still open), was marked do not contact, was contacted
 * by someone else inside the cool-down with an outcome that does not invite a retry, or was tried
 * `REENGAGE_MAX_RETRIES` times without an answer inside it and this is one more such try. The person who logged the
 * latest answer may log another, to correct it or because the candidate changed their mind; an answer (`FINAL_OUTCOMES`)
 * is never one try too many.
 */
export async function blockReason(
  db: Db,
  candidateId: string,
  now: Date,
  contact: NewContact,
): Promise<string | null> {
  return (
    (await hardBlock(db, candidateId, now, contact)) ??
    (contact.outcome !== null && !isRetryOutcome(contact.outcome)
      ? null
      : await capReason(db, candidateId, now))
  );
}

/** The refusals of `blockReason` that hold whatever the outcome is. */
async function hardBlock(
  db: Db,
  candidateId: string,
  now: Date,
  { callerId, logged }: Pick<NewContact, 'callerId' | 'logged'>,
): Promise<string | null> {
  const candidate = await db.candidate.findUnique({
    where: { id: candidateId },
    select: { archivedAt: true, vendorId: true },
  });
  if (!candidate || candidate.archivedAt) return NO_CANDIDATE;
  if (candidate.vendorId) {
    return 'This candidate belongs to a partner agency. Approach them through the vendor.';
  }
  const inPipeline = await db.submission.findFirst({
    where: { candidateId, ...LIVE_PIPELINE },
    select: { id: true },
  });
  if (
    inPipeline &&
    (logged === false ||
      pipelineStopsContact(await lastContactOutcome(db, candidateId)))
  ) {
    return 'This candidate is in a live pipeline. Work them through their requirement.';
  }
  return answerBlock(db, candidateId, now, callerId);
}

const ANSWER_SELECT = {
  createdAt: true,
  contactedBy: { select: { id: true, name: true } },
} satisfies Prisma.CandidateContactSelect;

/**
 * The refusal while the candidate is marked do not contact and the Owner has not reversed it, or null. It stops everyone,
 * also a call on a partner candidate with no job (T-2543), which has no cool-down.
 */
export async function doNotContactBlock(
  db: Pick<Db, 'candidateContact'>,
  candidateId: string,
): Promise<string | null> {
  const row = await db.candidateContact.findFirst({
    where: { candidateId, ...ACTIVE_DO_NOT_CONTACT },
    orderBy: { createdAt: 'desc' },
    select: ANSWER_SELECT,
  });
  return row
    ? `This candidate was marked do not contact by ${row.contactedBy.name} on ${DAY_FORMAT.format(row.createdAt)}. Only the Owner can reverse it.`
    : null;
}

/**
 * The part of `blockReason` that rests on what the candidate last answered: marked do not contact and not reversed (stops
 * everyone), or an answer inside the cool-down that someone else logged. Lead convert asks only this (T-2527, D-22523
 * line 5): linking a lead is no new approach, so a live pipeline and the retry cap do not stop it. The caller locks the
 * candidate row first.
 */
export async function answerBlock(
  db: Pick<Db, 'candidateContact'>,
  candidateId: string,
  now: Date,
  callerId: string | null,
): Promise<string | null> {
  const doNotContact = await doNotContactBlock(db, candidateId);
  if (doNotContact) return doNotContact;
  const answered = await db.candidateContact.findFirst({
    where: { candidateId, ...coolingDown(now) },
    orderBy: { createdAt: 'desc' },
    select: ANSWER_SELECT,
  });
  return answered && answered.contactedBy.id !== callerId
    ? `${answered.contactedBy.name} contacted this candidate on ${DAY_FORMAT.format(answered.createdAt)}. Wait ${REENGAGE_COOLDOWN_DAYS} days after an interested or not interested contact.`
    : null;
}

/** The retry cap: refuses one more try without an answer, never an answer. */
async function capReason(
  db: Db,
  candidateId: string,
  now: Date,
): Promise<string | null> {
  const [capped] = await cappedCandidateIds(db, now, [candidateId]);
  return capped
    ? `This candidate was tried ${REENGAGE_MAX_RETRIES} times in ${REENGAGE_COOLDOWN_DAYS} days without an answer. You can still log Interested, Not interested or Do not contact.`
    : null;
}
