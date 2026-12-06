import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AGENCY_VERIFICATION_HOURS,
  AGENCY_VERIFICATION_RESEND_SECONDS,
} from '@fa/shared';
import { hashPassword } from '../auth/password.js';
import { isStaffEmail, isVendorLoginEmail } from '../auth/login-identity.js';
import {
  hashOnboardingToken,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AgencyRegistrationNoticesService } from './agency-registration-notices.service.js';
import { verificationMail } from './agency-registration-mail.js';
import type {
  RegisterAgencyDto,
  ResendVerificationDto,
  VerifyAgencyEmailDto,
} from './dto/agency-registration.dto.js';
import type {
  PublicRegistrationReceiptResponse,
  PublicVerifiedResponse,
} from './dto/agency-registration.response.js';

/** The one sentence every signup and resend answers with, whatever the address is (no user enumeration). */
export const RECEIPT_MESSAGE =
  'If the details are valid, we have sent a confirmation link to your email address.';
export const LINK_NOT_VALID =
  'This verification link is not valid or has expired. Ask for a new one.';

const HOUR_MS = 60 * 60 * 1000;

/**
 * What an agency does on the public signup page (T-821, F-088, D-670): register, ask for another
 * link and confirm its email. No session; the routes sit behind `IntakeThrottleGuard`. **Nothing
 * here tells a caller whether an email is already a user, a vendor login or a pending request**:
 * every answer of register and resend is the same receipt, and the password is hashed first so the
 * time taken does not tell either. The verification token is 256 random bits, only its SHA-256 is
 * stored, and it opens only this registration's email check.
 */
@Injectable()
export class AgencyRegistrationPublicService {
  private readonly logger = new Logger(AgencyRegistrationPublicService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly notices: AgencyRegistrationNoticesService,
  ) {}

  async register(
    dto: RegisterAgencyDto,
    now = new Date(),
  ): Promise<PublicRegistrationReceiptResponse> {
    const passwordHash = await hashPassword(dto.password);
    const open = await this.prisma.agencyRegistration.findFirst({
      where: {
        email: dto.email,
        status: { in: ['PENDING_VERIFICATION', 'PENDING_APPROVAL'] },
      },
      select: { id: true, status: true },
    });
    if (open) {
      // Keep what the first person typed (someone else's address must not overwrite it): only send a fresh link.
      if (open.status === 'PENDING_VERIFICATION') {
        await this.sendLink(open.id, now);
      }
      return { message: RECEIPT_MESSAGE };
    }
    // A staff email in any agency gets the receipt and no mail, so nobody can be mailed by a stranger (T-1502).
    if (
      (await isStaffEmail(this.prisma, dto.email)) ||
      (await isVendorLoginEmail(this.prisma, dto.email))
    ) {
      return { message: RECEIPT_MESSAGE };
    }
    const token = newOnboardingToken();
    try {
      const row = await this.prisma.agencyRegistration.create({
        data: {
          agencyName: dto.agencyName,
          ownerName: dto.ownerName,
          email: dto.email,
          phone: dto.phone ?? null,
          passwordHash,
          verifyTokenHash: hashOnboardingToken(token),
          verifyExpiresAt: new Date(
            now.getTime() + AGENCY_VERIFICATION_HOURS * HOUR_MS,
          ),
          verifySentAt: now,
        },
        select: { code: true },
      });
      await this.deliver(row.code, dto.email, dto.ownerName, token);
    } catch (error) {
      // A racing signup for the same email hit the partial unique index: the same receipt.
      if (!isUniqueViolation(error)) throw error;
    }
    return { message: RECEIPT_MESSAGE };
  }

  async resend(
    dto: ResendVerificationDto,
    now = new Date(),
  ): Promise<PublicRegistrationReceiptResponse> {
    const open = await this.prisma.agencyRegistration.findFirst({
      where: { email: dto.email, status: 'PENDING_VERIFICATION' },
      select: { id: true },
    });
    if (open) await this.sendLink(open.id, now);
    return { message: RECEIPT_MESSAGE };
  }

  async verify(
    dto: VerifyAgencyEmailDto,
    now = new Date(),
  ): Promise<PublicVerifiedResponse> {
    const row = await this.prisma.agencyRegistration.findUnique({
      where: { verifyTokenHash: hashOnboardingToken(dto.token) },
      select: {
        id: true,
        code: true,
        agencyName: true,
        status: true,
        verifyExpiresAt: true,
      },
    });
    if (!row) throw new NotFoundException(LINK_NOT_VALID);
    if (row.status === 'PENDING_APPROVAL') {
      // A second click (or a mail scanner) is fine: the email is already confirmed.
      return { agencyName: row.agencyName, status: row.status };
    }
    if (
      row.status !== 'PENDING_VERIFICATION' ||
      !row.verifyExpiresAt ||
      row.verifyExpiresAt <= now
    ) {
      throw new NotFoundException(LINK_NOT_VALID);
    }
    const moved = await this.prisma.agencyRegistration.updateMany({
      where: { id: row.id, status: 'PENDING_VERIFICATION' },
      data: { status: 'PENDING_APPROVAL', verifiedAt: now },
    });
    // Only the click that moved the row tells the platform; a racing second click moved nothing.
    if (moved.count === 1) await this.notices.confirmed(row);
    return { agencyName: row.agencyName, status: 'PENDING_APPROVAL' };
  }

  /** A new link for a registration still waiting for its email check; at most one per wait window. */
  private async sendLink(id: string, now: Date): Promise<void> {
    const token = newOnboardingToken();
    const claimed = await this.prisma.agencyRegistration.updateMany({
      where: {
        id,
        status: 'PENDING_VERIFICATION',
        OR: [
          { verifySentAt: null },
          {
            verifySentAt: {
              lte: new Date(
                now.getTime() - AGENCY_VERIFICATION_RESEND_SECONDS * 1000,
              ),
            },
          },
        ],
      },
      data: {
        verifyTokenHash: hashOnboardingToken(token),
        verifyExpiresAt: new Date(
          now.getTime() + AGENCY_VERIFICATION_HOURS * HOUR_MS,
        ),
        verifySentAt: now,
      },
    });
    if (claimed.count === 0) return;
    const row = await this.prisma.agencyRegistration.findUniqueOrThrow({
      where: { id },
      select: { code: true, email: true, ownerName: true },
    });
    await this.deliver(row.code, row.email, row.ownerName, token);
  }

  /** Best effort: a mail that cannot go out never changes the answer, and the log never holds the link or the address. */
  private async deliver(
    code: number,
    to: string,
    ownerName: string,
    token: string,
  ): Promise<void> {
    try {
      // Inside the try: the row exists already, so a missing setting is logged like a failed send, not a 500.
      const origin = this.config.getOrThrow<string>('WEB_ORIGIN');
      const link = `${origin.replace(/\/$/, '')}/register/verify/${token}`;
      await this.mail.send(verificationMail(to, ownerName, link));
    } catch (error) {
      this.logger.warn(
        `Verification mail for registration ${code} was not sent: ${error instanceof Error ? error.constructor.name : 'unknown error'}.`,
      );
    }
  }
}
