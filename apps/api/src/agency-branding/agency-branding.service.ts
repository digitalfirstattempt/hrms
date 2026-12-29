import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  LOGO_MAX_BYTES,
  NOTIFICATION_TEMPLATE_DEFAULTS,
  NOTIFICATION_TEMPLATE_KEYS,
  NOTIFICATION_TEMPLATE_LABEL,
  NOTIFICATION_TEMPLATE_PURPOSE,
  TEMPLATE_PLACEHOLDERS,
  TEMPLATE_PLACEHOLDERS_OF,
  TEMPLATE_SAMPLE_VALUES,
  renderTemplate,
  unknownPlaceholders,
  type NotificationTemplateKey,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { storedFileName } from '../candidates/resume-file.js';
import type { UploadedResume } from '../candidates/resume-file.js';
import { isPlatformOperator } from '../common/agency.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { inspectLogo, pdfImageOf } from '../common/logo-image.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { validationException } from '../common/validation-errors.js';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { MailWording } from '../mail/invoice-mail.js';
import type {
  AgencyBrandingResponse,
  ShellBrandingResponse,
  NotificationTemplateList,
  NotificationTemplateResponse,
} from './dto/agency-branding.response.js';
import type { UpdateAgencyBrandingDto } from './dto/update-agency-branding.dto.js';
import type { UpdateNotificationTemplateDto } from './dto/update-notification-template.dto.js';
import type { InvoiceBranding } from './invoice-branding.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;

export const NO_LOGO = 'No logo has been uploaded.';
const NOT_PLATFORM = 'Only the platform operator may do this.';
export const NO_FILE = 'Send the logo in the "file" field.';
export const EMPTY_FILE = 'The logo file is empty.';
const LOGO_TOO_LARGE = `The logo must be ${LOGO_MAX_BYTES / 1024} KB or smaller.`;

const SELECT = {
  accentColor: true,
  tagline: true,
  footerNote: true,
  logoName: true,
  logoMimeType: true,
  logoSize: true,
  logoWidth: true,
  logoHeight: true,
  updatedAt: true,
} as const;

/**
 * An agency's branding (T-827, F-094, D-690 to D-692): the look of its invoices (logo, accent colour,
 * tagline, footer line) and the wording of its mails. Everything here is read and written for the
 * caller's own agency (`caller.agencyId`, read from the database by the session guard, never from a
 * request), so one agency's Owner can never see or change another's. The controller limits who may
 * read and who may write; the logo file is reached only through this agency's row.
 */
@Injectable()
export class AgencyBrandingService {
  private readonly logger = new Logger(AgencyBrandingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  async get(caller: Caller): Promise<AgencyBrandingResponse> {
    const [agency, row] = await Promise.all([
      this.agencyName(caller),
      this.prisma.agencyBranding.findUnique({
        where: { agencyId: caller.agencyId },
        select: SELECT,
      }),
    ]);
    return this.toResponse(agency, row);
  }

  /** The agency name and logo version for the staff shell; every signed-in person of the agency may read it (T-1531). */
  async shell(caller: Caller): Promise<ShellBrandingResponse> {
    const [agencyName, row] = await Promise.all([
      this.agencyName(caller),
      this.prisma.agencyBranding.findUnique({
        where: { agencyId: caller.agencyId },
        select: { logoKey: true, updatedAt: true },
      }),
    ]);
    return {
      agencyName,
      logoVersion: row?.logoKey ? row.updatedAt.toISOString() : null,
    };
  }

  /** Saves the colour, tagline and footer line the body names; the row is made on the first save. */
  async update(
    caller: Caller,
    dto: UpdateAgencyBrandingDto,
  ): Promise<AgencyBrandingResponse> {
    const values = {
      accentColor: dto.accentColor,
      tagline: dto.tagline,
      footerNote: dto.footerNote,
      updatedById: caller.id,
    };
    const [agency, row] = await Promise.all([
      this.agencyName(caller),
      this.prisma.agencyBranding.upsert({
        where: { agencyId: caller.agencyId },
        create: { agencyId: caller.agencyId, ...values },
        update: values,
        select: SELECT,
      }),
    ]);
    return this.toResponse(agency, row);
  }

  /**
   * Replaces the logo. The type is read from the bytes (PNG or JPEG, one the PDF can carry), never from
   * the name or the browser; the new file is written first, the row switched under a row lock, then the
   * old file removed, and the new file removed again if the switch fails.
   */
  async uploadLogo(
    caller: Caller,
    file: UploadedResume | undefined,
  ): Promise<AgencyBrandingResponse> {
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    if (file.size > LOGO_MAX_BYTES) {
      throw new BadRequestException(LOGO_TOO_LARGE);
    }
    const checked = inspectLogo(file.buffer);
    if (!checked.ok) throw new BadRequestException(checked.error);
    const { info } = checked;

    const key = this.storage.newKey(info.extension);
    await this.storage.write(key, file.buffer);
    let oldKey: string | null;
    try {
      oldKey = await this.prisma.$transaction(async (tx) => {
        await tx.agencyBranding.upsert({
          where: { agencyId: caller.agencyId },
          create: { agencyId: caller.agencyId, updatedById: caller.id },
          update: {},
          select: { id: true },
        });
        const [locked] = await tx.$queryRaw<
          { logoKey: string | null; logoSize: number | null }[]
        >`
          SELECT "logoKey", "logoSize" FROM "agency_brandings"
          WHERE "agencyId" = ${caller.agencyId}
          FOR UPDATE`;
        // Only the growth counts: the logo it replaces leaves (T-824, D-732).
        await this.limits.assertWithin(
          tx,
          caller.agencyId,
          'STORAGE_BYTES',
          file.size - (locked?.logoSize ?? 0),
        );
        await tx.agencyBranding.update({
          where: { agencyId: caller.agencyId },
          data: {
            logoKey: key,
            logoName: storedFileName(file.originalname, info.extension, 'logo'),
            logoMimeType: info.mimeType,
            logoSize: file.size,
            logoWidth: info.width,
            logoHeight: info.height,
            updatedById: caller.id,
          },
          select: { id: true },
        });
        // The agency's own Owner leaves a trail row too, as app settings do (D-812).
        await tx.appSettingChange.create({
          data: {
            agencyId: caller.agencyId,
            settingKey: 'branding.logo',
            fromValue: { logo: Boolean(locked?.logoKey) },
            toValue: { logo: true },
            changedById: caller.id,
          },
          select: { id: true },
        });
        return locked?.logoKey ?? null;
      });
    } catch (error) {
      // The switch failed: the original error is what the caller needs, not a failed clean-up.
      await this.discard(caller.agencyId, key);
      throw error;
    }
    if (oldKey) await this.discard(caller.agencyId, oldKey);
    return this.get(caller);
  }

  /** Takes the logo off the invoices and deletes the file. 404 when there is none. */
  async removeLogo(caller: Caller): Promise<AgencyBrandingResponse> {
    await this.dropLogo(caller.agencyId, caller.id);
    return this.get(caller);
  }

  /**
   * The platform operator takes any agency's logo off (T-1533, D-812): 403 for anyone else, 404 for an unknown agency or
   * one with no logo. The file is deleted, so its bytes leave the agency's storage count.
   */
  async removeLogoAsPlatform(
    operator: Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>,
    agencyId: string,
  ): Promise<AgencyBrandingResponse> {
    if (!isPlatformOperator(operator)) {
      throw new ForbiddenException(NOT_PLATFORM);
    }
    await this.agencyName({ agencyId });
    await this.dropLogo(agencyId, operator.id, true);
    return this.get({ id: operator.id, agencyId });
  }

  private async dropLogo(
    agencyId: string,
    actorId: string,
    byPlatform = false,
  ): Promise<void> {
    const oldKey = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ logoKey: string | null }[]>`
        SELECT "logoKey" FROM "agency_brandings"
        WHERE "agencyId" = ${agencyId}
        FOR UPDATE`;
      if (!locked?.logoKey) throw new NotFoundException(NO_LOGO);
      await tx.agencyBranding.update({
        where: { agencyId },
        data: {
          logoKey: null,
          logoName: null,
          logoMimeType: null,
          logoSize: null,
          logoWidth: null,
          logoHeight: null,
          updatedById: actorId,
        },
        select: { id: true },
      });
      // The platform acting on another agency leaves a row that agency's Audit Center shows (D-812).
      if (byPlatform) {
        await tx.appSettingChange.create({
          data: {
            agencyId,
            settingKey: 'branding.logo',
            fromValue: { logo: true },
            toValue: { logo: false },
            changedById: actorId,
          },
          select: { id: true },
        });
      }
      return locked.logoKey;
    });
    await this.discard(agencyId, oldKey);
  }

  /**
   * Deletes a logo file the database no longer points at. A failure is logged, never thrown: the row already switched, and
   * the answer must not be a 500 for a change that took effect.
   */
  private async discard(agencyId: string, key: string): Promise<void> {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.error(
        `A logo file of agency ${agencyId} could not be deleted: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }

  /** The logo file of the caller's agency; 404 when there is none. */
  async readLogo(caller: Caller): Promise<StoredFile> {
    const row = await this.prisma.agencyBranding.findUnique({
      where: { agencyId: caller.agencyId },
      select: { logoKey: true, logoName: true, logoMimeType: true },
    });
    if (!row?.logoKey || !row.logoName || !row.logoMimeType) {
      throw new NotFoundException(NO_LOGO);
    }
    const opened = await this.storage.read(row.logoKey);
    if (!opened) throw new NotFoundException(NO_LOGO);
    return {
      stream: opened.stream,
      fileName: row.logoName,
      mimeType: row.logoMimeType,
      sizeBytes: opened.size,
    };
  }

  /**
   * What the caller's agency's invoice PDF prints, or null when it set nothing. A logo whose file is gone
   * or unreadable is left off and logged: an invoice must still print.
   */
  async invoiceBranding(caller: Caller): Promise<InvoiceBranding | null> {
    const row = await this.prisma.agencyBranding.findUnique({
      where: { agencyId: caller.agencyId },
      select: {
        accentColor: true,
        tagline: true,
        footerNote: true,
        logoKey: true,
        logoWidth: true,
        logoHeight: true,
      },
    });
    if (!row) return null;
    let logo: InvoiceBranding['logo'] = null;
    if (row.logoKey && row.logoWidth && row.logoHeight) {
      try {
        logo = {
          data: pdfImageOf(await this.readBytes(row.logoKey)),
          width: row.logoWidth,
          height: row.logoHeight,
        };
      } catch (error) {
        this.logger.error(
          `The logo of agency ${caller.agencyId} could not be read for an invoice: ${error instanceof Error ? error.name : 'error'}`,
        );
      }
    }
    if (!logo && !row.accentColor && !row.tagline && !row.footerNote) {
      return null;
    }
    return {
      logo,
      accentColor: row.accentColor,
      tagline: row.tagline,
      footerNote: row.footerNote,
    };
  }

  /** The agency's mail templates: its own wording or the shipped default, each with a preview. */
  async templates(caller: Caller): Promise<NotificationTemplateList> {
    const rows = await this.prisma.agencyNotificationTemplate.findMany({
      where: { agencyId: caller.agencyId },
      select: { key: true, subject: true, body: true, updatedAt: true },
    });
    return {
      items: NOTIFICATION_TEMPLATE_KEYS.map((key) =>
        templateResponse(key, rows.find((row) => row.key === key) ?? null),
      ),
    };
  }

  /** Saves the agency's wording of one mail. 400 for a second line in the subject or an unknown `{{name}}`. */
  async setTemplate(
    caller: Caller,
    key: NotificationTemplateKey,
    dto: UpdateNotificationTemplateDto,
  ): Promise<NotificationTemplateResponse> {
    const allowed = TEMPLATE_PLACEHOLDERS_OF[key];
    const problems: Record<string, string> = {};
    if (/[\r\n]/.test(dto.subject)) {
      problems['subject'] = 'The subject must be one line.';
    } else {
      const unknown = unknownPlaceholders(dto.subject, allowed);
      if (unknown.length > 0)
        problems['subject'] = unknownMessage(unknown, allowed);
    }
    const unknownInBody = unknownPlaceholders(dto.body, allowed);
    if (unknownInBody.length > 0) {
      problems['body'] = unknownMessage(unknownInBody, allowed);
    }
    if (Object.keys(problems).length > 0) {
      throw validationException(
        Object.entries(problems).map(([property, message]) => ({
          property,
          constraints: { template: message },
        })),
      );
    }
    const values = {
      subject: dto.subject,
      body: dto.body,
      updatedById: caller.id,
    };
    const row = await this.prisma.$transaction(async (tx) => {
      const before = await tx.agencyNotificationTemplate.findUnique({
        where: { agencyId_key: { agencyId: caller.agencyId, key } },
        select: { subject: true, body: true },
      });
      const saved = await tx.agencyNotificationTemplate.upsert({
        where: { agencyId_key: { agencyId: caller.agencyId, key } },
        create: { agencyId: caller.agencyId, key, ...values },
        update: values,
        select: { key: true, subject: true, body: true, updatedAt: true },
      });
      await tx.appSettingChange.create({
        data: {
          agencyId: caller.agencyId,
          settingKey: `branding.template.${key}`,
          fromValue: before
            ? { subject: before.subject, body: before.body }
            : { default: true },
          toValue: { subject: dto.subject, body: dto.body },
          changedById: caller.id,
        },
        select: { id: true },
      });
      return saved;
    });
    return templateResponse(key, row);
  }

  /** Goes back to the shipped wording: the agency's row is deleted. Resetting a default is a no-op. */
  async resetTemplate(
    caller: Caller,
    key: NotificationTemplateKey,
  ): Promise<NotificationTemplateResponse> {
    await this.prisma.agencyNotificationTemplate.deleteMany({
      where: { agencyId: caller.agencyId, key },
    });
    return templateResponse(key, null);
  }

  /**
   * The wording a mail of this kind goes out with: the agency's name and its own text, else `fallback` (the
   * retired Owner settings of the offer letter mail), else the shipped default.
   */
  async wording(
    caller: Pick<SessionUser, 'agencyId'>,
    key: NotificationTemplateKey,
    fallback?: { subject: string; body: string },
  ): Promise<MailWording> {
    const [agencyName, row] = await Promise.all([
      this.agencyName(caller),
      this.prisma.agencyNotificationTemplate.findUnique({
        where: { agencyId_key: { agencyId: caller.agencyId, key } },
        select: { subject: true, body: true },
      }),
    ]);
    return {
      agencyName,
      ...(row ?? fallback ?? NOTIFICATION_TEMPLATE_DEFAULTS[key]),
    };
  }

  /** The name of the caller's agency: what its documents and mails call it (T-2508d). */
  async agencyName(caller: Pick<SessionUser, 'agencyId'>): Promise<string> {
    const agency = await this.prisma.agency.findUnique({
      where: { id: caller.agencyId },
      select: { name: true },
    });
    if (!agency) throw new NotFoundException('This agency was not found.');
    return agency.name;
  }

  private async readBytes(key: string): Promise<Buffer> {
    const opened = await this.storage.read(key);
    if (!opened) throw new Error('The logo file is missing.');
    const chunks: Buffer[] = [];
    for await (const chunk of opened.stream) {
      chunks.push(Buffer.from(chunk as Buffer));
    }
    return Buffer.concat(chunks);
  }

  private toResponse(
    agencyName: string,
    row: {
      accentColor: string | null;
      tagline: string | null;
      footerNote: string | null;
      logoName: string | null;
      logoMimeType: string | null;
      logoSize: number | null;
      logoWidth: number | null;
      logoHeight: number | null;
      updatedAt: Date;
    } | null,
  ): AgencyBrandingResponse {
    return {
      agencyName,
      accentColor: row?.accentColor ?? null,
      tagline: row?.tagline ?? null,
      footerNote: row?.footerNote ?? null,
      logo:
        row &&
        row.logoName !== null &&
        row.logoMimeType !== null &&
        row.logoSize !== null &&
        row.logoWidth !== null &&
        row.logoHeight !== null
          ? {
              fileName: row.logoName,
              mimeType:
                row.logoMimeType === 'image/png' ? 'image/png' : 'image/jpeg',
              sizeBytes: row.logoSize,
              width: row.logoWidth,
              height: row.logoHeight,
            }
          : null,
      updatedAt: row ? row.updatedAt.toISOString() : null,
    };
  }
}

/** The 400 sentence for names a template may not use, listing the ones it may. */
function unknownMessage(unknown: string[], allowed: readonly string[]): string {
  const names = unknown.map((name) => `{{${name}}}`).join(', ');
  const ok = allowed.map((name) => `{{${name}}}`).join(', ');
  return `${names} ${unknown.length === 1 ? 'is' : 'are'} not filled in by this mail. Use only ${ok}.`;
}

function templateResponse(
  key: NotificationTemplateKey,
  row: { subject: string; body: string; updatedAt: Date } | null,
): NotificationTemplateResponse {
  const fallback = NOTIFICATION_TEMPLATE_DEFAULTS[key];
  const subject = row?.subject ?? fallback.subject;
  const body = row?.body ?? fallback.body;
  return {
    key,
    label: NOTIFICATION_TEMPLATE_LABEL[key],
    purpose: NOTIFICATION_TEMPLATE_PURPOSE[key],
    subject,
    body,
    isDefault: row === null,
    defaultSubject: fallback.subject,
    defaultBody: fallback.body,
    placeholders: TEMPLATE_PLACEHOLDERS_OF[key].map((name) => ({
      name,
      description: TEMPLATE_PLACEHOLDERS[name],
    })),
    previewSubject: renderTemplate(subject, TEMPLATE_SAMPLE_VALUES),
    previewBody: renderTemplate(body, TEMPLATE_SAMPLE_VALUES),
    updatedAt: row ? row.updatedAt.toISOString() : null,
  };
}
