import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PLATFORM_BRANDING_DEFAULT,
  canManageAgencyRegistrations,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { emailHoldersFull } from '../auth/login-identity.js';
import { indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolationOn } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { approvedMail, rejectedMail } from './agency-registration-mail.js';
import type {
  ListAgencyRegistrationsQuery,
  RejectAgencyRegistrationDto,
} from './dto/agency-registration.dto.js';
import type {
  AgencyRegistrationPage,
  AgencyRegistrationResponse,
} from './dto/agency-registration.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

/** The leave type a new agency starts with; the migration created the same row for the first agency (T-419). */
const DEFAULT_LEAVE_TYPE_NAME = 'General';
const NOT_PLATFORM = 'Only the platform owner reviews agency requests.';
const NOT_FOUND = 'This agency request was not found.';
const ALREADY_DECIDED = 'This request was already decided.';
const NOT_VERIFIED = 'The applicant has not confirmed their email yet.';
const EMAIL_IN_USE =
  'This email already belongs to a sign-in. Reject the request or ask the applicant to use another email.';

const SELECT = {
  id: true,
  code: true,
  agencyName: true,
  ownerName: true,
  email: true,
  phone: true,
  status: true,
  verifiedAt: true,
  decidedAt: true,
  rejectionReason: true,
  createdAt: true,
  decidedBy: { select: { id: true, name: true } },
  agency: { select: { id: true, code: true, name: true } },
} satisfies Prisma.AgencyRegistrationSelect;

type Row = Prisma.AgencyRegistrationGetPayload<{ select: typeof SELECT }>;

function toResponse(row: Row): AgencyRegistrationResponse {
  return {
    id: row.id,
    code: row.code,
    agencyName: row.agencyName,
    ownerName: row.ownerName,
    email: row.email,
    phone: row.phone,
    status: row.status,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decidedBy: row.decidedBy,
    rejectionReason: row.rejectionReason,
    agency: row.agency,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Review of agency registrations (T-821, F-088, D-670), for the Owner of the platform agency only
 * (`canManageAgencyRegistrations`: role and agency; any other Owner is 403 before any read). A
 * registration belongs to no agency until it is approved, so these reads are platform-wide and
 * carry no `inAgency` filter on purpose. Approval creates the agency and its first Owner in one
 * transaction (the agency id is a fresh one, never the caller's), then the stored password hash is
 * cleared. Decisions lock the row and answer 409 when it already moved.
 */
@Injectable()
export class AgencyRegistrationsService {
  private readonly logger = new Logger(AgencyRegistrationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  async list(
    caller: Caller,
    query: ListAgencyRegistrationsQuery,
  ): Promise<AgencyRegistrationPage> {
    this.assertPlatform(caller);
    const where: Prisma.AgencyRegistrationWhereInput = {
      AND: [
        query.status ? { status: query.status } : {},
        query.q
          ? {
              OR: [
                { agencyName: { contains: query.q, mode: 'insensitive' } },
                { ownerName: { contains: query.q, mode: 'insensitive' } },
                { email: { contains: query.q, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const [rows, total, waitingCount] = await this.prisma.$transaction([
      this.prisma.agencyRegistration.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.agencyRegistration.count({ where }),
      this.prisma.agencyRegistration.count({
        where: { status: 'PENDING_APPROVAL' },
      }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
      waitingCount,
    };
  }

  async findOne(
    caller: Caller,
    id: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<AgencyRegistrationResponse> {
    this.assertPlatform(caller);
    const row = await db.agencyRegistration.findUnique({
      where: { id },
      select: SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  async approve(
    caller: Caller,
    id: string,
    now = new Date(),
  ): Promise<AgencyRegistrationResponse> {
    this.assertPlatform(caller);
    // Read before anything is written: a missing setting must not fail a request that is already approved.
    const origin = this.config
      .getOrThrow<string>('WEB_ORIGIN')
      .replace(/\/$/, '');
    let response: AgencyRegistrationResponse;
    try {
      response = await this.prisma.$transaction(async (tx) => {
        const reg = await this.lockPending(tx, id);
        if (reg.passwordHash === null)
          throw new ConflictException(ALREADY_DECIDED);
        const vendorLogin = await tx.vendorUser.findUnique({
          where: { email: reg.email },
          select: { id: true },
        });
        if (vendorLogin || (await emailHoldersFull(tx, reg.email))) {
          throw new ConflictException(EMAIL_IN_USE);
        }
        const agency = await tx.agency.create({
          data: { name: reg.agencyName },
          select: { id: true },
        });
        await tx.user.create({
          data: {
            name: reg.ownerName,
            email: reg.email,
            passwordHash: reg.passwordHash,
            role: 'BOSS',
            agencyId: agency.id,
            // The business day in India, not the UTC day: an approval just after midnight India time is still "yesterday" in UTC.
            joiningDate: toDbDate(indiaDay(now)),
          },
          select: { id: true },
        });
        // Platform defaults, written from the code and never copied from another agency (T-1500, D-780): the one leave type
        // every agency starts with (the migration made the same row for the first agency). Every other setting has no row until
        // its Owner saves one, and is read as the shipped default meanwhile.
        await tx.leaveType.create({
          data: { agencyId: agency.id, name: DEFAULT_LEAVE_TYPE_NAME },
          select: { id: true },
        });
        // The platform's default look (T-1533, D-812): a branding row the agency's Owner may change.
        await tx.agencyBranding.create({
          data: {
            agencyId: agency.id,
            accentColor: PLATFORM_BRANDING_DEFAULT.accentColor,
            tagline: PLATFORM_BRANDING_DEFAULT.tagline,
            updatedById: caller.id,
          },
          select: { id: true },
        });
        await tx.agencyRegistration.update({
          where: { id },
          data: {
            status: 'APPROVED',
            decidedById: caller.id,
            decidedAt: now,
            agencyId: agency.id,
            passwordHash: null,
            verifyTokenHash: null,
          },
        });
        return this.findOne(caller, id, tx);
      });
    } catch (error) {
      // The email was taken between the check and the write. Any other clash (agency, branding) is rethrown and the global filter answers 409.
      if (isUniqueViolationOn(error, 'email')) throw new ConflictException(EMAIL_IN_USE);
      throw error;
    }
    const r = response;
    await this.startTrial(r.code, r.agency?.id ?? null, now);
    await this.notify(
      r.code,
      approvedMail(r.email, r.ownerName, r.agencyName, `${origin}/login`),
    );
    return r;
  }

  /**
   * Gives the new agency its trial right after approval (T-823, D-680). `startTrial` is safe to repeat, and the
   * Subscription page starts one for an agency that has none, so a failure here is logged and does not undo the approval.
   */
  private async startTrial(
    code: number,
    agencyId: string | null,
    now: Date,
  ): Promise<void> {
    if (!agencyId) return;
    try {
      await this.subscriptions.startTrial(agencyId, now);
    } catch (error) {
      this.logger.error(
        `Trial for registration ${code} was not started: ${error instanceof Error ? error.constructor.name : 'unknown error'}.`,
      );
    }
  }

  async reject(
    caller: Caller,
    id: string,
    dto: RejectAgencyRegistrationDto,
    now = new Date(),
  ): Promise<AgencyRegistrationResponse> {
    this.assertPlatform(caller);
    const response = await this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, id);
      await tx.agencyRegistration.update({
        where: { id },
        data: {
          status: 'REJECTED',
          decidedById: caller.id,
          decidedAt: now,
          rejectionReason: dto.reason,
          passwordHash: null,
          verifyTokenHash: null,
        },
      });
      return this.findOne(caller, id, tx);
    });
    await this.notify(
      response.code,
      rejectedMail(
        response.email,
        response.ownerName,
        response.agencyName,
        dto.reason,
      ),
    );
    return response;
  }

  private assertPlatform(caller: Caller): void {
    if (!canManageAgencyRegistrations(caller)) {
      throw new ForbiddenException(NOT_PLATFORM);
    }
  }

  /** The row, locked, and still waiting for approval (an unverified one is 409 with its own sentence). */
  private async lockPending(tx: Prisma.TransactionClient, id: string) {
    const row = await this.lockOpen(tx, id);
    if (row.status !== 'PENDING_APPROVAL')
      throw new ConflictException(NOT_VERIFIED);
    return row;
  }

  /** The row, locked, and not decided yet (a rejection does not need the email confirmed). */
  private async lockOpen(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "agency_registrations" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.agencyRegistration.findUnique({
      where: { id },
      select: {
        status: true,
        email: true,
        ownerName: true,
        agencyName: true,
        passwordHash: true,
      },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    if (row.status === 'APPROVED' || row.status === 'REJECTED') {
      throw new ConflictException(ALREADY_DECIDED);
    }
    return row;
  }

  /** The decision mail is best effort: the decision stands whether or not it goes out. */
  private async notify(
    code: number,
    message: Parameters<MailService['send']>[0],
  ): Promise<void> {
    try {
      await this.mail.send(message);
    } catch (error) {
      this.logger.warn(
        `Decision mail for registration ${code} was not sent: ${error instanceof Error ? error.constructor.name : 'unknown error'}.`,
      );
    }
  }
}
