import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  RATE_ESCALATION_DEFAULT_LEAD_DAYS,
  canSeeClientFee,
  commercialTermsFieldError,
  escalateTerms,
  escalationError,
  type CommercialTerms,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { normaliseTerms, rulesJson, termsOf } from './client-commercial.js';
import type {
  CreateRateEscalationDto,
  ListRateEscalationsQuery,
  ProposeRateEscalationDto,
  RateEscalationNoteDto,
} from './dto/rate-escalation.dto.js';
import type {
  RateEscalationChangePage,
  RateEscalationItemPage,
  RateEscalationPage,
  RateEscalationResponse,
} from './dto/rate-escalation.response.js';
import { effectiveFromError } from './fee-revisions.js';
import { FeeRevisionsService } from './fee-revisions.service.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';
import {
  escalationDueState,
  nextEscalationDay,
  proposeFromOf,
} from './rate-escalations.js';

type Caller = Pick<
  SessionUser,
  'id' | 'name' | 'role' | 'reportsToId' | 'agencyId'
>;

const ESCALATION_NOT_FOUND = 'This rate escalation was not found.';
const ONE_ACTIVE =
  'This client already has an active rate escalation. End it before scheduling another.';
const WHO = { select: { id: true, name: true } } as const;

const SELECT = {
  id: true,
  clientId: true,
  kind: true,
  basisPoints: true,
  model: true,
  feePaise: true,
  feeBasisPoints: true,
  minFeePaise: true,
  feeBase: true,
  feeRules: true,
  anchorOn: true,
  nextOn: true,
  proposeFrom: true,
  repeatMonths: true,
  leadDays: true,
  status: true,
  reason: true,
  createdAt: true,
  createdBy: WHO,
  changes: {
    where: { action: 'PROPOSED' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: { revisionId: true, occurrenceOn: true, createdAt: true },
  },
} satisfies Prisma.ClientRateEscalationSelect;

type Row = Prisma.ClientRateEscalationGetPayload<{ select: typeof SELECT }>;

/** Active schedules that may propose now: their lead window has opened and the client has no revision waiting (a proposal would be refused). One rule for the worklist filter and the dashboard alert. */
export function readyToPropose(
  today: string,
): Prisma.ClientRateEscalationWhereInput {
  return {
    status: 'ACTIVE',
    proposeFrom: { lte: toDbDate(today) },
    client: { feeRevisions: { none: { status: 'PENDING' } } },
  };
}

/**
 * `seeRates` is `canSeeClientFee(caller.role)`: a TL reads the schedule (when, how often, its state) but neither the
 * rise nor the new terms, which are client rates (T-1767, D-2172, Excel FLOW-016).
 */
function respond(
  row: Row,
  today: string,
  seeRates: boolean,
): RateEscalationResponse {
  const { changes, model, feeRules, ...rest } = row;
  const last = changes[0];
  return {
    id: row.id,
    clientId: row.clientId,
    kind: row.kind,
    basisPoints: seeRates ? row.basisPoints : null,
    terms:
      seeRates && row.kind === 'FIXED_TERMS' && model
        ? termsOf({ ...rest, model, feeRules })
        : null,
    nextOn: fromDbDate(row.nextOn),
    proposeFrom: fromDbDate(row.proposeFrom),
    repeatMonths: row.repeatMonths,
    leadDays: row.leadDays,
    status: row.status,
    dueState: row.status === 'ACTIVE' ? escalationDueState(row, today) : null,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    lastProposal:
      last?.revisionId && last.occurrenceOn
        ? {
            revisionId: last.revisionId,
            effectiveFrom: fromDbDate(last.occurrenceOn),
            proposedAt: last.createdAt.toISOString(),
          }
        : null,
  };
}

/**
 * Scheduled rate escalation (T-908, F-175, D-363). A schedule on a client (a percentage rise or fixed
 * new terms, once or every N months) **never changes a rate**: proposing an occurrence adds a PENDING
 * fee revision through `FeeRevisionsService.createPending`, the same rule and approval as a person's
 * request (T-895, D-336), from the schedule's day and not before today, so no past invoice is
 * touched. Reads follow `clientScope`; writes are Owner and Manager (route rule) on an active client
 * in scope; every write locks the client first and re-checks scope under the lock. Every step writes a
 * `client_rate_escalation_changes` row in the same transaction.
 */
@Injectable()
export class ClientRateEscalationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  async list(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<RateEscalationPage> {
    await this.visible(caller, clientId);
    const where: Prisma.ClientRateEscalationWhereInput = { clientId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientRateEscalation.findMany({
        where,
        select: SELECT,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientRateEscalation.count({ where }),
    ]);
    const today = indiaDay(new Date());
    return {
      items: rows.map((r) => respond(r, today, canSeeClientFee(caller.role))),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Schedules across the caller's clients, soonest day first. */
  async worklist(
    caller: Caller,
    query: ListRateEscalationsQuery,
  ): Promise<RateEscalationItemPage> {
    const today = indiaDay(new Date());
    const status = query.status ?? 'ACTIVE';
    const filters: Prisma.ClientRateEscalationWhereInput[] = [
      { client: clientScope(caller) },
      { client: { archivedAt: null } },
      { status },
    ];
    if (query.due) filters.push(readyToPropose(today));
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.q) {
      filters.push({
        client: { name: { contains: query.q, mode: 'insensitive' } },
      });
    }
    const where: Prisma.ClientRateEscalationWhereInput = { AND: filters };
    const { rows, total } = await this.prisma.$transaction(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.clientRateEscalation.findMany({
          where,
          select: {
            ...SELECT,
            client: { select: { id: true, code: true, name: true } },
          },
          orderBy: [{ nextOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        tx.clientRateEscalation.count({ where }),
      ]);
      return { rows, total };
    }, READ_TRANSACTION);
    return {
      items: rows.map((r) => ({
        ...respond(r, today, canSeeClientFee(caller.role)),
        client: r.client,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    clientId: string,
    dto: CreateRateEscalationDto,
  ): Promise<RateEscalationResponse> {
    const today = indiaDay(new Date());
    const fixed = this.checkShape(dto, today);
    await this.editable(caller, clientId);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, clientId);
        await this.editable(caller, clientId, tx);
        const active = await tx.clientRateEscalation.findFirst({
          where: { clientId, status: 'ACTIVE' },
          select: { id: true },
        });
        if (active) throw new ConflictException(ONE_ACTIVE);
        if (!fixed) {
          const base = await this.revisions.inForce(clientId, dto.nextOn, tx);
          const problem = base
            ? escalationError(base.terms, dto.basisPoints ?? 0)
            : null;
          if (problem) throw new BadRequestException(problem);
        }
        const leadDays = dto.leadDays ?? RATE_ESCALATION_DEFAULT_LEAD_DAYS;
        const created = await tx.clientRateEscalation.create({
          data: {
            clientId,
            kind: dto.kind,
            basisPoints: fixed ? null : (dto.basisPoints ?? null),
            ...(fixed
              ? {
                  model: fixed.model,
                  feePaise: fixed.feePaise,
                  feeBasisPoints: fixed.feeBasisPoints,
                  minFeePaise: fixed.minFeePaise,
                  feeBase: fixed.feeBase,
                  feeRules: rulesJson(fixed) ?? Prisma.DbNull,
                }
              : {}),
            anchorOn: toDbDate(dto.nextOn),
            nextOn: toDbDate(dto.nextOn),
            proposeFrom: toDbDate(proposeFromOf(dto.nextOn, leadDays)),
            repeatMonths: fixed ? null : (dto.repeatMonths ?? null),
            leadDays,
            reason: dto.reason,
            createdById: caller.id,
            changes: {
              create: {
                action: 'CREATED',
                occurrenceOn: toDbDate(dto.nextOn),
                note: dto.reason,
                changedById: caller.id,
              },
            },
          },
          select: SELECT,
        });
        return created;
      });
      return respond(row, today, canSeeClientFee(caller.role));
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(ONE_ACTIVE);
      throw error;
    }
  }

  /** Turns the schedule's next occurrence into a PENDING fee revision and moves the schedule on. */
  async propose(
    caller: Caller,
    clientId: string,
    id: string,
    dto: ProposeRateEscalationDto,
  ): Promise<RateEscalationResponse> {
    const today = indiaDay(new Date());
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, clientId);
        await this.editable(caller, clientId, tx);
        const current = await this.active(tx, clientId, id);
        if (fromDbDate(current.proposeFrom) > today) {
          throw new ConflictException(
            `Not due yet. A revision can be proposed from ${fromDbDate(current.proposeFrom)}.`,
          );
        }
        const nextOn = fromDbDate(current.nextOn);
        const effectiveFrom = dto.effectiveFrom ?? nextOn;
        if (effectiveFrom < nextOn) {
          throw new BadRequestException(
            `The effective date cannot be earlier than the schedule's day, ${nextOn}.`,
          );
        }
        const problem = effectiveFromError(effectiveFrom, today);
        if (problem) {
          throw new BadRequestException(
            `${problem} Give a date from today, or skip this occurrence.`,
          );
        }
        const terms = await this.termsFor(tx, clientId, current, effectiveFrom);
        const revision = await this.revisions.createPending(
          tx,
          caller,
          clientId,
          terms,
          effectiveFrom,
          `Scheduled rate escalation: ${current.reason}`,
        );
        await this.advance(tx, current, nextOn, effectiveFrom, {
          action: 'PROPOSED',
          occurrenceOn: toDbDate(effectiveFrom),
          revisionId: revision.id,
          note: null,
          changedById: caller.id,
        });
        return this.read(tx, id);
      });
      return respond(row, today, canSeeClientFee(caller.role));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'This client already has a fee revision waiting for a decision.',
        );
      }
      throw error;
    }
  }

  /** Passes over the next occurrence without proposing anything. */
  async skip(
    caller: Caller,
    clientId: string,
    id: string,
    dto: RateEscalationNoteDto,
  ): Promise<RateEscalationResponse> {
    const today = indiaDay(new Date());
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.editable(caller, clientId, tx);
      const current = await this.active(tx, clientId, id);
      const nextOn = fromDbDate(current.nextOn);
      await this.advance(tx, current, nextOn, nextOn > today ? nextOn : today, {
        action: 'SKIPPED',
        occurrenceOn: current.nextOn,
        revisionId: null,
        note: dto.note ?? null,
        changedById: caller.id,
      });
      return this.read(tx, id);
    });
    return respond(row, today, canSeeClientFee(caller.role));
  }

  async end(
    caller: Caller,
    clientId: string,
    id: string,
    dto: RateEscalationNoteDto,
  ): Promise<RateEscalationResponse> {
    const today = indiaDay(new Date());
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.editable(caller, clientId, tx);
      const current = await this.active(tx, clientId, id);
      await this.finish(tx, current.id, {
        action: 'ENDED',
        revisionId: null,
        note: dto.note ?? null,
        changedById: caller.id,
      });
      return this.read(tx, id);
    });
    return respond(row, today, canSeeClientFee(caller.role));
  }

  async changes(
    caller: Caller,
    clientId: string,
    id: string,
    query: PaginationQuery,
  ): Promise<RateEscalationChangePage> {
    const found = await this.prisma.clientRateEscalation.findFirst({
      where: { id, clientId, client: clientScope(caller) },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(ESCALATION_NOT_FOUND);
    const where: Prisma.ClientRateEscalationChangeWhereInput = {
      escalationId: id,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientRateEscalationChange.findMany({
        where,
        select: {
          id: true,
          action: true,
          occurrenceOn: true,
          revisionId: true,
          note: true,
          createdAt: true,
          changedBy: WHO,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientRateEscalationChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...r,
        occurrenceOn: fromDbDate(r.occurrenceOn),
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The fixed terms (normalised and valid) for FIXED_TERMS, `null` for PERCENT; throws 400 on a body that does not fit its kind. */
  private checkShape(
    dto: CreateRateEscalationDto,
    today: string,
  ): CommercialTerms | null {
    const day = effectiveFromError(dto.nextOn, today);
    if (day) throw badField('nextOn', day);
    if (dto.kind === 'PERCENT') {
      if (!dto.basisPoints) {
        throw badField('basisPoints', 'Enter the rise as a percentage.');
      }
      if (dto.terms) {
        throw new BadRequestException(
          'A percentage rise takes no fixed terms.',
        );
      }
      return null;
    }
    if (!dto.terms) throw badField('terms', 'Enter the new terms.');
    if (dto.basisPoints) {
      throw new BadRequestException('Fixed terms take no percentage rise.');
    }
    if (dto.repeatMonths) {
      throw badField('repeatMonths', 'Fixed new terms happen once.');
    }
    const terms = normaliseTerms(dto.terms);
    const problem = commercialTermsFieldError(terms);
    if (problem) throw badField(`terms.${problem.field}`, problem.message);
    return terms;
  }

  /** The terms to propose for `effectiveFrom`: the fixed ones, or the ones in force that day raised by the percentage. */
  private async termsFor(
    tx: Prisma.TransactionClient,
    clientId: string,
    current: Row,
    effectiveFrom: string,
  ): Promise<CommercialTerms> {
    if (current.kind === 'FIXED_TERMS' && current.model) {
      return termsOf({ ...current, model: current.model });
    }
    await this.revisions.ensureBaseline(tx, clientId);
    const base = await this.revisions.inForce(clientId, effectiveFrom, tx);
    if (!base) {
      throw new ConflictException('No fee terms were in force on that day.');
    }
    const problem = escalationError(base.terms, current.basisPoints ?? 0);
    if (problem) throw new ConflictException(problem);
    return escalateTerms(base.terms, current.basisPoints ?? 0);
  }

  /** Moves a repeating schedule to its next day, or ends a one-off; writes the step's log row. */
  private async advance(
    tx: Prisma.TransactionClient,
    current: Row,
    nextOn: string,
    handledThrough: string,
    step: StepLog,
  ): Promise<void> {
    const following = nextEscalationDay(
      fromDbDate(current.anchorOn),
      current.repeatMonths,
      handledThrough,
    );
    if (following === null) {
      await this.finish(tx, current.id, step);
      return;
    }
    await tx.clientRateEscalation.update({
      where: { id: current.id },
      data: {
        nextOn: toDbDate(following),
        proposeFrom: toDbDate(proposeFromOf(following, current.leadDays)),
        changes: { create: step },
      },
    });
  }

  private async finish(
    tx: Prisma.TransactionClient,
    id: string,
    step: StepLog,
  ): Promise<void> {
    const { count } = await tx.clientRateEscalation.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: 'ENDED' },
    });
    if (count === 0) {
      throw new ConflictException('This rate escalation has already ended.');
    }
    await tx.clientRateEscalationChange.create({
      data: {
        escalationId: id,
        // A one-off that was proposed or skipped ends with that step's own row, with no second "ended" row.
        ...step,
      },
    });
  }

  /** The schedule of the client, 404 if there is none and 409 once it has ended. The caller holds the client lock. */
  private async active(
    tx: Prisma.TransactionClient,
    clientId: string,
    id: string,
  ): Promise<Row> {
    const found = await tx.clientRateEscalation.findFirst({
      where: { id, clientId },
      select: SELECT,
    });
    if (!found) throw new NotFoundException(ESCALATION_NOT_FOUND);
    if (found.status !== 'ACTIVE') {
      throw new ConflictException('This rate escalation has already ended.');
    }
    return found;
  }

  private async read(tx: Prisma.TransactionClient, id: string): Promise<Row> {
    return tx.clientRateEscalation.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
  }

  private async visible(
    caller: Caller,
    clientId: string,
    db: Pick<Prisma.TransactionClient, 'client'> = this.prisma,
  ) {
    const row = await db.client.findFirst({
      where: { AND: [{ id: clientId }, clientScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }

  private async editable(
    caller: Caller,
    clientId: string,
    db: Pick<Prisma.TransactionClient, 'client'> = this.prisma,
  ) {
    const row = await db.client.findFirst({
      where: {
        AND: [{ id: clientId }, { archivedAt: null }, clientScope(caller)],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }
}

/** One log row of a step; the schedule's id is added where it is written. */
type StepLog = Omit<
  Prisma.ClientRateEscalationChangeUncheckedCreateInput,
  'escalationId'
>;

/** A 400 whose sentence is also keyed by the property it is about, so the form shows it by that field (T-1120). */
function badField(field: string, message: string): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    message: [message],
    error: 'Bad Request',
    fields: { [field]: [message] },
  });
}
