import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CANDIDATE_REASSIGN_ERRORS,
  CANDIDATE_REASSIGN_TARGET_ROLES,
  isManager,
  isOwner,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { createNotifications } from '../common/create-notifications.js';
import { candidateWriteScope, userEditScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NO_CANDIDATE } from './candidate-visible.js';
import type {
  CandidateReassignResponse,
  ReassignCandidateDto,
  ReassignOptionPage,
  ReassignOptionsQuery,
} from './dto/reassign-candidate.dto.js';

type Caller = Pick<
  SessionUser,
  'id' | 'name' | 'role' | 'reportsToId' | 'agencyId'
>;

export const NOT_ALLOWED = 'You do not have permission to do this.';
export const TARGET_INVALID =
  'Choose an active Manager, Team Lead or Recruiter you may hand candidates to.';
export const SAME_OWNER = 'This person already owns the candidate.';
export const OWNER_MOVED =
  'Someone else reassigned this candidate just now. Reload and try again.';

/** The bell sentence the new owner reads (T-2446a): who handed which candidate to them. */
export function reassignedMessage(
  byName: string,
  candidateName: string,
  code: number,
): string {
  return `${byName} reassigned ${candidateName} (CAND-${String(code).padStart(4, '0')}) to you.`;
}

function refusal(
  status: 400 | 409,
  code: string,
  message: string,
): BadRequestException | ConflictException {
  const body = {
    statusCode: status,
    error: status === 400 ? 'Bad Request' : 'Conflict',
    code,
    message,
  };
  return status === 400
    ? new BadRequestException(body)
    : new ConflictException(body);
}

/**
 * The candidates a caller may hand on (T-2446, D-22446). Owner: every candidate of the agency. Manager: only the ones
 * they may read and edit (`candidateWriteScope`: their own and those submitted to their clients' jobs). A candidate their
 * line owns but they cannot read stays out (404), so reassign never widens a read scope (CH-09). Everyone else: refused.
 */
export function reassignCandidateScope(
  caller: Caller,
): Prisma.CandidateWhereInput {
  if (isOwner(caller.role)) return inAgency(caller);
  if (isManager(caller.role)) {
    return { AND: [inAgency(caller), candidateWriteScope(caller)] };
  }
  throw new ForbiddenException(NOT_ALLOWED);
}

/**
 * Who a caller may hand a candidate to: an active (not archived) person of the agency. Owner: any Manager, TL or
 * Recruiter. Manager: themselves or a TL or Recruiter in their line (`userEditScope`).
 */
export function reassignTargetScope(caller: Caller): Prisma.UserWhereInput {
  const base: Prisma.UserWhereInput[] = [
    inAgency(caller),
    { archivedAt: null },
  ];
  if (isOwner(caller.role)) {
    return {
      AND: [...base, { role: { in: [...CANDIDATE_REASSIGN_TARGET_ROLES] } }],
    };
  }
  if (isManager(caller.role)) {
    // A Manager's `userEditScope` is never the Owner's `{}`, so it is safe inside `OR`.
    return {
      AND: [...base, { OR: [{ id: caller.id }, userEditScope(caller)] }],
    };
  }
  throw new ForbiddenException(NOT_ALLOWED);
}

/**
 * Reassigning a candidate to another recruiter (T-2446, CH-09, D-22446). Recruiter data stays private; the Owner and
 * Managers distribute it. Each move is locked and logged in `candidate_owner_changes` in the same transaction.
 */
@Injectable()
export class CandidateReassignService {
  constructor(private readonly prisma: PrismaService) {}

  async reassign(
    caller: Caller,
    candidateId: string,
    dto: ReassignCandidateDto,
  ): Promise<CandidateReassignResponse> {
    const candidate = await this.findCandidate(caller, candidateId);
    const target = await this.prisma.user.findFirst({
      where: { AND: [{ id: dto.ownerId }, reassignTargetScope(caller)] },
      select: { id: true },
    });
    if (!target) {
      throw refusal(
        400,
        CANDIDATE_REASSIGN_ERRORS.targetInvalid,
        TARGET_INVALID,
      );
    }
    if (target.id === candidate.ownerId) {
      throw refusal(400, CANDIDATE_REASSIGN_ERRORS.sameOwner, SAME_OWNER);
    }
    return this.prisma.$transaction(async (tx) => {
      // Scope was checked before the lock: a move by someone else in between must not be overwritten (lockUnchanged).
      const [locked] = await tx.$queryRaw<
        { ownerId: string; archivedAt: Date | null }[]
      >`SELECT "ownerId", "archivedAt" FROM "candidates" WHERE "id" = ${candidate.id} FOR UPDATE`;
      if (!locked || locked.archivedAt !== null) {
        throw new NotFoundException(NO_CANDIDATE);
      }
      if (locked.ownerId !== candidate.ownerId) {
        throw refusal(409, CANDIDATE_REASSIGN_ERRORS.ownerMoved, OWNER_MOVED);
      }
      const updated = await tx.candidate.update({
        where: { id: candidate.id },
        data: { ownerId: target.id },
        select: {
          id: true,
          code: true,
          owner: { select: { id: true, name: true } },
        },
      });
      await tx.candidateOwnerChange.create({
        data: {
          agencyId: caller.agencyId,
          candidateId: candidate.id,
          fromOwnerId: locked.ownerId,
          toOwnerId: target.id,
          changedById: caller.id,
        },
      });
      // In-app only (not a popup kind, so no default email); a caller who takes the candidate is not told (T-2446a).
      if (target.id !== caller.id) {
        await createNotifications(tx, [
          {
            userId: target.id,
            kind: 'CANDIDATE_REASSIGNED',
            message: reassignedMessage(
              caller.name,
              candidate.name,
              candidate.code,
            ),
          },
        ]);
      }
      return updated;
    });
  }

  /** The people the caller may hand this candidate to, by name; its current owner is left out. */
  async options(
    caller: Caller,
    candidateId: string,
    query: ReassignOptionsQuery,
  ): Promise<ReassignOptionPage> {
    const candidate = await this.findCandidate(caller, candidateId);
    const where: Prisma.UserWhereInput = {
      AND: [
        reassignTargetScope(caller),
        { id: { not: candidate.ownerId } },
        query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: { id: true, name: true, role: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** 404 unless the candidate is live and the caller may reassign it, so out of scope looks like missing. */
  private async findCandidate(
    caller: Caller,
    candidateId: string,
  ): Promise<{ id: string; ownerId: string; name: string; code: number }> {
    const candidate = await this.prisma.candidate.findFirst({
      where: {
        AND: [
          { id: candidateId },
          reassignCandidateScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true, ownerId: true, name: true, code: true },
    });
    if (!candidate) throw new NotFoundException(NO_CANDIDATE);
    return candidate;
  }
}
