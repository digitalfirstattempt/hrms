import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CLIENT_ONBOARDING_INVITE_DAYS } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientOnboardingInviteScope } from '../common/data-scope.js';
import { indiaDay, sentenceDay } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  MailSendError,
  MailService,
} from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreatedOnboardingInviteResponse,
  OnboardingInvitePage,
  OnboardingInviteResponse,
} from './dto/onboarding.response.js';
import type {
  CreateOnboardingInviteDto,
  InviteState,
  ListOnboardingInvitesQuery,
} from './dto/staff.dto.js';
import { hashOnboardingToken, newOnboardingToken } from './onboarding-token.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This link was not found.';
const NOT_REVOCABLE = 'Only a link that is still open can be revoked.';
const DAY_MS = 24 * 60 * 60 * 1000;

const INVITE_SELECT = {
  id: true,
  companyHint: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
  submission: { select: { id: true } },
} satisfies Prisma.ClientOnboardingInviteSelect;

type InviteRow = Prisma.ClientOnboardingInviteGetPayload<{
  select: typeof INVITE_SELECT;
}>;

/** The state of a link, worked out on read and never stored. */
export function inviteState(
  row: Pick<InviteRow, 'revokedAt' | 'expiresAt' | 'submission'>,
  now: Date,
): InviteState {
  if (row.revokedAt) return 'REVOKED';
  if (row.submission) return 'USED';
  return row.expiresAt <= now ? 'EXPIRED' : 'OPEN';
}

function toResponse(row: InviteRow, now: Date): OnboardingInviteResponse {
  return {
    id: row.id,
    companyHint: row.companyHint,
    state: inviteState(row, now),
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    submissionId: row.submission?.id ?? null,
  };
}

/** The filter of one state (the twin of `inviteState`; change both together). */
function stateWhere(
  state: InviteState,
  now: Date,
): Prisma.ClientOnboardingInviteWhereInput {
  switch (state) {
    case 'REVOKED':
      return { revokedAt: { not: null } };
    case 'USED':
      return { revokedAt: null, submission: { isNot: null } };
    case 'EXPIRED':
      return { revokedAt: null, submission: null, expiresAt: { lte: now } };
    case 'OPEN':
      return { revokedAt: null, submission: null, expiresAt: { gt: now } };
  }
}

/**
 * Onboarding links (T-830, F-097, D-324): issued and revoked by the Owner and Managers, read
 * through `clientOnboardingInviteScope`. The token is made here, shown once and stored only as
 * its SHA-256. Issuing and revoking each write a `client_onboarding_events` row.
 */
@Injectable()
export class OnboardingInvitesService {
  private readonly logger = new Logger(OnboardingInvitesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  async create(
    caller: Caller,
    dto: CreateOnboardingInviteDto,
    now = new Date(),
  ): Promise<CreatedOnboardingInviteResponse> {
    const email = dto.email ?? null;
    // Refused before anything is made, so a failed ask leaves no link behind.
    if (email && !this.mail.isSetUp()) {
      throw new ConflictException(MAIL_NOT_SET_UP);
    }
    const token = newOnboardingToken();
    const days = dto.days ?? CLIENT_ONBOARDING_INVITE_DAYS;
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.clientOnboardingInvite.create({
        data: {
          tokenHash: hashOnboardingToken(token),
          companyHint: dto.companyHint ?? null,
          expiresAt: new Date(now.getTime() + days * DAY_MS),
          createdById: caller.id,
        },
        select: INVITE_SELECT,
      });
      await tx.clientOnboardingEvent.create({
        data: { inviteId: created.id, kind: 'INVITED', changedById: caller.id },
      });
      return created;
    });
    const sent = email ? await this.email(caller, row, email, token) : null;
    return {
      ...toResponse(row, now),
      token,
      emailedTo: sent?.error === null ? email : null,
      emailError: sent?.error ?? null,
    };
  }

  /** Mails the link and logs an EMAILED event on success; a failed send never undoes the link. */
  private async email(
    caller: Caller,
    row: InviteRow,
    to: string,
    token: string,
  ): Promise<{ error: string | null }> {
    const origin = this.config.getOrThrow<string>('WEB_ORIGIN');
    const link = `${origin.replace(/\/$/, '')}/onboard/${token}`;
    const greeting = row.companyHint
      ? `Hello ${row.companyHint.replace(/\s+/g, ' ').trim()},`
      : 'Hello,';
    try {
      await this.mail.send({
        to,
        subject: 'Your onboarding link',
        text: `${greeting}\n\nPlease share your company details and documents using this private link:\n${link}\n\nThe link is open until ${sentenceDay(indiaDay(row.expiresAt))}. Please do not forward it.\n`,
      });
    } catch (err) {
      if (!(err instanceof MailSendError)) throw err;
      this.logger.warn(`Onboarding link email failed: ${err.message}`);
      // The relay's reason (host, port, driver text) stays in the log; staff see the plain sentence (T-2414).
      return { error: MAIL_SEND_FAILED };
    }
    await this.prisma.clientOnboardingEvent.create({
      data: {
        inviteId: row.id,
        kind: 'EMAILED',
        reason: to,
        changedById: caller.id,
      },
    });
    return { error: null };
  }

  async list(
    caller: Caller,
    query: ListOnboardingInvitesQuery,
    now = new Date(),
  ): Promise<OnboardingInvitePage> {
    const where: Prisma.ClientOnboardingInviteWhereInput = {
      AND: [
        clientOnboardingInviteScope(caller),
        query.state ? stateWhere(query.state, now) : {},
        query.q
          ? { companyHint: { contains: query.q, mode: 'insensitive' } }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientOnboardingInvite.findMany({
        where,
        select: INVITE_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientOnboardingInvite.count({ where }),
    ]);
    return {
      items: rows.map((r) => toResponse(r, now)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Closes a link that has no submission yet. */
  async revoke(
    caller: Caller,
    id: string,
    now = new Date(),
  ): Promise<OnboardingInviteResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      const found = await tx.clientOnboardingInvite.findFirst({
        where: { AND: [{ id }, clientOnboardingInviteScope(caller)] },
        select: { id: true },
      });
      if (!found) throw new NotFoundException(NOT_FOUND);
      // The same row lock the public submit takes, so a revoke and a submit never both win.
      await tx.$queryRaw`SELECT "id" FROM "client_onboarding_invites" WHERE "id" = ${id} FOR UPDATE`;
      // Guarded: only a link with no submission and no earlier revoke can be closed.
      const { count } = await tx.clientOnboardingInvite.updateMany({
        where: { id, revokedAt: null, submission: null },
        data: { revokedAt: now, revokedById: caller.id },
      });
      if (count === 0) throw new ConflictException(NOT_REVOCABLE);
      await tx.clientOnboardingEvent.create({
        data: { inviteId: id, kind: 'REVOKED', changedById: caller.id },
      });
      return tx.clientOnboardingInvite.findUniqueOrThrow({
        where: { id },
        select: INVITE_SELECT,
      });
    });
    return toResponse(row, now);
  }
}
