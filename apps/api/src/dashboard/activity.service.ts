import { ACTIVITY_FEED_SIZE } from '@fa/shared';
import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  candidateScope,
  interviewScope,
  joiningScope,
  offerLetterScope,
  stageChangeScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { newestEvents, toEvent } from './activity.js';
import type { ActivityFeedResponse } from './dto/activity.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NEWEST = [{ createdAt: 'desc' }, { id: 'desc' }] as const;
const TAKE = ACTIVITY_FEED_SIZE;
const BY = { select: { name: true } } as const;
const CANDIDATE = { select: { id: true, name: true } } as const;
/** A submission's candidate and requirement title, for every event that hangs off one. */
const SUBMISSION = {
  select: {
    candidate: CANDIDATE,
    requirement: { select: { title: true } },
  },
} as const;

/**
 * The "Live activity" feed (T-792, F-016, D-126): the newest events of the logs that already exist, merged. Each source
 * is read in the caller's data scope (the builder of its own model, never a new one) on live submissions only, so a
 * Manager sees events on their own clients and the Owner everything. No table, no push: the web card asks again.
 */
@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async get(user: Caller): Promise<ActivityFeedResponse> {
    const live = { submission: LIVE_SUBMISSION };
    return this.prisma.$transaction(async (db) => {
      const [moves, candidates, interviews, joinings, letters] =
        await Promise.all([
          db.submissionStageChange.findMany({
            where: { AND: [stageChangeScope(user), live] },
            select: {
              id: true,
              createdAt: true,
              fromStage: true,
              toStage: true,
              changedBy: BY,
              submission: SUBMISSION,
            },
            orderBy: [...NEWEST],
            take: TAKE,
          }),
          db.candidate.findMany({
            where: { AND: [candidateScope(user), { archivedAt: null }] },
            select: { id: true, name: true, createdAt: true, owner: BY },
            orderBy: [...NEWEST],
            take: TAKE,
          }),
          db.interview.findMany({
            where: { AND: [interviewScope(user), live] },
            select: {
              id: true,
              createdAt: true,
              createdBy: BY,
              submission: SUBMISSION,
            },
            orderBy: [...NEWEST],
            take: TAKE,
          }),
          db.joining.findMany({
            where: { AND: [joiningScope(user), live] },
            select: {
              id: true,
              createdAt: true,
              createdBy: BY,
              submission: SUBMISSION,
            },
            orderBy: [...NEWEST],
            take: TAKE,
          }),
          db.offerLetter.findMany({
            where: { AND: [offerLetterScope(user), live] },
            select: {
              id: true,
              createdAt: true,
              createdBy: BY,
              submission: SUBMISSION,
            },
            orderBy: [...NEWEST],
            take: TAKE,
          }),
        ]);

      return {
        items: newestEvents(
          [
            moves.map((m) =>
              toEvent(m.fromStage ? 'STAGE_MOVED' : 'SUBMISSION_CREATED', {
                id: m.id,
                createdAt: m.createdAt,
                actor: m.changedBy,
                candidate: m.submission.candidate,
                requirementTitle: m.submission.requirement.title,
                fromStage: m.fromStage,
                toStage: m.toStage,
              }),
            ),
            candidates.map((c) =>
              toEvent('CANDIDATE_ADDED', {
                id: c.id,
                createdAt: c.createdAt,
                actor: c.owner,
                candidate: c,
                requirementTitle: null,
              }),
            ),
            interviews.map((i) =>
              toEvent('INTERVIEW_SCHEDULED', {
                id: i.id,
                createdAt: i.createdAt,
                actor: i.createdBy,
                candidate: i.submission.candidate,
                requirementTitle: i.submission.requirement.title,
              }),
            ),
            joinings.map((j) =>
              toEvent('JOINING_SCHEDULED', {
                id: j.id,
                createdAt: j.createdAt,
                actor: j.createdBy,
                candidate: j.submission.candidate,
                requirementTitle: j.submission.requirement.title,
              }),
            ),
            letters.map((l) =>
              toEvent('OFFER_LETTER_PREPARED', {
                id: l.id,
                createdAt: l.createdAt,
                actor: l.createdBy,
                candidate: l.submission.candidate,
                requirementTitle: l.submission.requirement.title,
              }),
            ),
          ],
          ACTIVITY_FEED_SIZE,
        ),
      };
    }, READ_TRANSACTION);
  }
}
