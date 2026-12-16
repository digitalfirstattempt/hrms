import type { ReadStream } from 'node:fs';
import { extname } from 'node:path';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ClientsService } from '../clients/clients.service.js';
import { clientOnboardingScope, clientScope } from '../common/data-scope.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  OnboardingClientMatch,
  OnboardingMatchField,
  OnboardingSubmissionPage,
  OnboardingSubmissionResponse,
} from './dto/onboarding.response.js';
import type {
  ApproveOnboardingDto,
  ListOnboardingSubmissionsQuery,
  RejectOnboardingDto,
} from './dto/staff.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOT_FOUND = 'This submission was not found.';
const NOT_FOUND_DOCUMENT = 'This document was not found.';
const NO_AGREEMENT_PDF =
  'This submission has no PDF agreement to copy. Approve without the option.';
const STORAGE_FAILED =
  'The documents could not be copied right now. Nothing was approved, please try again.';
const ALREADY_DECIDED = 'This submission has already been decided.';

const DETAIL_SELECT = {
  id: true,
  code: true,
  status: true,
  companyName: true,
  industry: true,
  gstin: true,
  address: true,
  city: true,
  state: true,
  createdAt: true,
  decidedAt: true,
  rejectionReason: true,
  clientId: true,
  decidedBy: { select: { id: true, name: true } },
  contacts: {
    select: {
      id: true,
      name: true,
      designation: true,
      email: true,
      phone: true,
      isPrimary: true,
    },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
  },
  documents: {
    select: {
      id: true,
      kind: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.ClientOnboardingSubmissionSelect;

type DetailRow = Prisma.ClientOnboardingSubmissionGetPayload<{
  select: typeof DETAIL_SELECT;
}>;

function toDetail(
  row: DetailRow,
  { matches, matchesTruncated }: MatchResult,
): OnboardingSubmissionResponse {
  const { createdAt, decidedAt, documents, ...rest } = row;
  return {
    ...rest,
    matches,
    matchesTruncated,
    documents: documents.map(({ createdAt: at, ...d }) => ({
      ...d,
      uploadedAt: at.toISOString(),
    })),
    submittedAt: createdAt.toISOString(),
    decidedAt: decidedAt?.toISOString() ?? null,
  };
}

/** Most matches shown; a warning needs a few names, not a list. */
const MAX_MATCHES = 10;

type MatchResult = {
  matches: OnboardingClientMatch[];
  matchesTruncated: boolean;
};
const NO_MATCHES: MatchResult = { matches: [], matchesTruncated: false };

const normalGstin = (v: string | null) => v?.trim().toUpperCase() || null;
const normalName = (v: string) => v.trim().replace(/\s+/g, ' ').toLowerCase();

export type OnboardingDownload = {
  stream: ReadStream;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

async function readAll(stream: ReadStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** `ONB-0001`, `0001` or `1` as a code. */
function parseCode(q: string): number | null {
  const match = /^(?:ONB[-\s]?)?(\d{1,9})$/i.exec(q);
  return match ? Number(match[1]) : null;
}

/**
 * Review of what clients sent through their links (T-830, F-097, D-324), for the Owner and
 * Managers through `clientOnboardingScope`. Approving creates the Client through
 * `ClientsService.create` (so its code, first change row and commercial snapshot are the usual
 * ones) with the contacts, in the same transaction as the decision; rejecting needs a reason.
 * Each decision writes a `client_onboarding_events` row. Documents stay on the submission.
 */
@Injectable()
export class OnboardingSubmissionsService {
  private readonly logger = new Logger(OnboardingSubmissionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clients: ClientsService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  async list(
    caller: Caller,
    query: ListOnboardingSubmissionsQuery,
  ): Promise<OnboardingSubmissionPage> {
    const code = query.q ? parseCode(query.q) : null;
    const where: Prisma.ClientOnboardingSubmissionWhereInput = {
      AND: [
        clientOnboardingScope(caller),
        query.status ? { status: query.status } : {},
        query.q
          ? {
              OR: [
                { companyName: { contains: query.q, mode: 'insensitive' } },
                { city: { contains: query.q, mode: 'insensitive' } },
                ...(code === null ? [] : [{ code }]),
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientOnboardingSubmission.findMany({
        where,
        select: {
          id: true,
          code: true,
          status: true,
          companyName: true,
          city: true,
          createdAt: true,
          contacts: {
            where: { isPrimary: true },
            select: { name: true },
            take: 1,
          },
          _count: { select: { documents: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientOnboardingSubmission.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        code: r.code,
        status: r.status,
        companyName: r.companyName,
        city: r.city,
        primaryContactName: r.contacts[0]?.name ?? null,
        documentCount: r._count.documents,
        submittedAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async findOne(
    caller: Caller,
    id: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<OnboardingSubmissionResponse> {
    const row = await db.clientOnboardingSubmission.findFirst({
      where: { AND: [{ id }, clientOnboardingScope(caller)] },
      select: DETAIL_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const found =
      row.status === 'PENDING'
        ? await this.matches(caller, row, db)
        : NO_MATCHES;
    return toDetail(row, found);
  }

  /**
   * Clients that look like the same company (T-830e, D-580): the same GSTIN (trimmed, upper case)
   * or the same company name (trimmed, inner spaces collapsed, case ignored). Exact only, no fuzzy
   * search. The candidates come from SQL over the clients of the caller's agency, but only ids; what is returned is read
   * back through `clientScope`, so a client outside the caller's scope is never named. Archived
   * clients are included and marked. One more than `MAX_MATCHES` is read so the answer can say
   * the list was cut (`matchesTruncated`).
   */
  private async matches(
    caller: Caller,
    row: Pick<DetailRow, 'companyName' | 'gstin'>,
    db: Prisma.TransactionClient | PrismaService,
  ): Promise<MatchResult> {
    const gstin = normalGstin(row.gstin);
    const name = normalName(row.companyName);
    const candidates = await db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "clients"
      WHERE "agencyId" = ${caller.agencyId}
        AND (lower(regexp_replace(btrim("name"), '[[:space:]]+', ' ', 'g')) = ${name}
          OR (${gstin}::text IS NOT NULL AND upper(btrim("gstin")) = ${gstin}))`;
    if (candidates.length === 0) return NO_MATCHES;
    const clients = await db.client.findMany({
      where: {
        AND: [{ id: { in: candidates.map((c) => c.id) } }, clientScope(caller)],
      },
      select: {
        id: true,
        code: true,
        name: true,
        gstin: true,
        archivedAt: true,
      },
      orderBy: [{ code: 'asc' }],
      take: MAX_MATCHES + 1,
    });
    const matches = clients.flatMap((c): OnboardingClientMatch[] => {
      const matchedOn: OnboardingMatchField[] = [];
      if (gstin && normalGstin(c.gstin) === gstin) matchedOn.push('GSTIN');
      if (normalName(c.name) === name) matchedOn.push('NAME');
      // SQL and JS can disagree on exotic white space or case (NBSP, some Unicode): a row
      // the JS rule does not confirm is no match.
      if (matchedOn.length === 0) return [];
      return [
        {
          id: c.id,
          code: c.code,
          name: c.name,
          gstin: c.gstin,
          matchedOn,
          archived: c.archivedAt !== null,
        },
      ];
    });
    return {
      matches: matches.slice(0, MAX_MATCHES),
      matchesTruncated: matches.length > MAX_MATCHES,
    };
  }

  /** One uploaded file, opened for streaming. The scope is checked first (404). */
  async download(
    caller: Caller,
    id: string,
    documentId: string,
  ): Promise<OnboardingDownload> {
    const row = await this.prisma.clientOnboardingDocument.findFirst({
      where: {
        id: documentId,
        submission: { AND: [{ id }, clientOnboardingScope(caller)] },
      },
      select: { id: true, key: true, fileName: true, mimeType: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND_DOCUMENT);
    const file = await this.storage.read(row.key);
    if (!file) {
      this.logger.error(`Onboarding document file missing for ${row.id}.`);
      throw new NotFoundException(NOT_FOUND_DOCUMENT);
    }
    return {
      stream: file.stream,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: file.size,
    };
  }

  async approve(
    caller: Caller,
    id: string,
    dto: ApproveOnboardingDto,
    now = new Date(),
  ): Promise<OnboardingSubmissionResponse> {
    const copiedKeys: string[] = [];
    try {
      return await this.prisma.$transaction(async (tx) => {
        copiedKeys.length = 0;
        return this.approveIn(tx, caller, id, dto, now, copiedKeys);
      });
    } catch (error) {
      await Promise.all(copiedKeys.map((key) => this.removeQuietly(key)));
      throw error;
    }
  }

  private async approveIn(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
    dto: ApproveOnboardingDto,
    now: Date,
    copiedKeys: string[],
  ): Promise<OnboardingSubmissionResponse> {
    const submission = await this.lockPending(tx, caller, id);
    const client = await this.clients.create(
      caller,
      {
        name: submission.companyName,
        industry: submission.industry,
        gstin: submission.gstin,
        address: submission.address,
        city: submission.city,
        state: submission.state,
        // The submission's city is the client's first location (T-2085, D-2252).
        ...(submission.city
          ? {
              locations: [
                {
                  city: submission.city,
                  state: submission.state,
                  address: submission.address,
                },
              ],
            }
          : {}),
        ...(dto.managerId ? { managerId: dto.managerId } : {}),
      },
      tx,
    );
    await tx.clientContact.createMany({
      data: submission.contacts.map((c) => ({
        clientId: client.id,
        name: c.name,
        designation: c.designation,
        email: c.email,
        phone: c.phone,
        isPrimary: c.isPrimary,
      })),
    });
    if (dto.copyAgreement) {
      await this.copyAgreement(tx, caller, id, client.id, now, copiedKeys);
    }
    await this.copyGstCertificates(tx, caller, id, client.id, copiedKeys);
    await tx.clientOnboardingSubmission.update({
      where: { id },
      data: {
        status: 'APPROVED',
        decidedById: caller.id,
        decidedAt: now,
        clientId: client.id,
      },
    });
    await tx.clientOnboardingEvent.create({
      data: {
        inviteId: submission.inviteId,
        submissionId: id,
        kind: 'APPROVED',
        changedById: caller.id,
      },
    });
    return this.findOne(caller, id, tx);
  }

  /**
   * T-830b (D-930): the submission's PDF AGREEMENT documents become a draft MSA of the new client,
   * oldest first as versions 1, 2, ... The files are copied under new keys (the submission keeps its
   * own), by the approver, inside the approval's transaction; `copiedKeys` lets the caller delete the
   * copies if the transaction fails. Nothing to copy is a 400 (the approval rolls back).
   */
  private async copyAgreement(
    tx: Prisma.TransactionClient,
    caller: Caller,
    submissionId: string,
    clientId: string,
    now: Date,
    copiedKeys: string[],
  ) {
    const docs = await tx.clientOnboardingDocument.findMany({
      where: {
        submissionId,
        kind: 'AGREEMENT',
        mimeType: 'application/pdf',
      },
      select: { key: true, fileName: true, sizeBytes: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (docs.length === 0) throw new BadRequestException(NO_AGREEMENT_PDF);
    await this.limits.assertWithin(
      tx,
      caller.agencyId,
      'STORAGE_BYTES',
      docs.reduce((sum, d) => sum + d.sizeBytes, 0),
    );
    const agreement = await tx.clientAgreement.create({
      data: {
        clientId,
        kind: 'MSA',
        title: 'Agreement from onboarding',
        status: 'DRAFT',
        effectiveOn: toDbDate(indiaDay(now)),
      },
      select: { id: true },
    });
    let version = 0;
    for (const doc of docs) {
      const { key, data } = await this.copyFile(
        doc.key,
        '.pdf',
        `Onboarding agreement file missing for ${doc.key}.`,
        copiedKeys,
      );
      version += 1;
      await tx.clientAgreementVersion.create({
        data: {
          agreementId: agreement.id,
          version,
          fileKey: key,
          fileName: doc.fileName,
          mimeType: 'application/pdf',
          sizeBytes: data.length,
          uploadedById: caller.id,
        },
      });
    }
  }

  /**
   * T-2085 (D-2252): the submission's GST certificate files become the new client's GST certificate versions
   * (T-1701), oldest first as 1, 2, ..., so the latest upload is the one in force. Copied under new keys like the
   * agreement, by the approver, inside the approval's transaction. No certificate uploaded copies nothing.
   */
  private async copyGstCertificates(
    tx: Prisma.TransactionClient,
    caller: Caller,
    submissionId: string,
    clientId: string,
    copiedKeys: string[],
  ) {
    const docs = await tx.clientOnboardingDocument.findMany({
      where: { submissionId, kind: 'GST_CERTIFICATE' },
      select: { key: true, fileName: true, mimeType: true, sizeBytes: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (docs.length === 0) return;
    await this.limits.assertWithin(
      tx,
      caller.agencyId,
      'STORAGE_BYTES',
      docs.reduce((sum, d) => sum + d.sizeBytes, 0),
    );
    let version = 0;
    for (const doc of docs) {
      const { key, data } = await this.copyFile(
        doc.key,
        extname(doc.key),
        `Onboarding GST certificate missing for ${doc.key}.`,
        copiedKeys,
      );
      version += 1;
      await tx.clientGstCertificate.create({
        data: {
          clientId,
          version,
          fileKey: key,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          sizeBytes: data.length,
          uploadedById: caller.id,
        },
      });
    }
  }

  /**
   * Copies one stored file under a new key. A missing source is a 404; any storage read or write error is a
   * 502 with a plain sentence (the raw error is only logged). The new key is recorded before the write so a
   * half-written copy is removed with the rest by the caller.
   */
  private async copyFile(
    sourceKey: string,
    ext: string,
    missingLog: string,
    copiedKeys: string[],
  ): Promise<{ key: string; data: Buffer }> {
    try {
      const file = await this.storage.read(sourceKey);
      if (!file) {
        this.logger.error(missingLog);
        throw new NotFoundException(NOT_FOUND_DOCUMENT);
      }
      const data = await readAll(file.stream);
      const key = this.storage.newKey(ext);
      copiedKeys.push(key);
      await this.storage.write(key, data);
      return { key, data };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      this.logger.error(
        `Copying onboarding file ${sourceKey} failed: ${(error as Error).message}`,
      );
      throw new BadGatewayException(STORAGE_FAILED);
    }
  }

  private async removeQuietly(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete copied file ${key}: ${(error as Error).message}`,
      );
    }
  }

  async reject(
    caller: Caller,
    id: string,
    dto: RejectOnboardingDto,
    now = new Date(),
  ): Promise<OnboardingSubmissionResponse> {
    return this.prisma.$transaction(async (tx) => {
      const submission = await this.lockPending(tx, caller, id);
      await tx.clientOnboardingSubmission.update({
        where: { id },
        data: {
          status: 'REJECTED',
          decidedById: caller.id,
          decidedAt: now,
          rejectionReason: dto.reason,
        },
      });
      await tx.clientOnboardingEvent.create({
        data: {
          inviteId: submission.inviteId,
          submissionId: id,
          kind: 'REJECTED',
          reason: dto.reason,
          changedById: caller.id,
        },
      });
      return this.findOne(caller, id, tx);
    });
  }

  /**
   * A pending submission in the caller's scope, its row locked. Scope is read first (404), then
   * the lock, then the status again under it (409), so two decisions at once give one winner.
   */
  private async lockPending(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
  ) {
    const visible = await tx.clientOnboardingSubmission.findFirst({
      where: { AND: [{ id }, clientOnboardingScope(caller)] },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException(NOT_FOUND);
    await tx.$queryRaw`SELECT "id" FROM "client_onboarding_submissions" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.clientOnboardingSubmission.findUniqueOrThrow({
      where: { id },
      select: {
        status: true,
        inviteId: true,
        companyName: true,
        industry: true,
        gstin: true,
        address: true,
        city: true,
        state: true,
        contacts: {
          select: {
            name: true,
            designation: true,
            email: true,
            phone: true,
            isPrimary: true,
          },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (row.status !== 'PENDING') throw new ConflictException(ALREADY_DECIDED);
    return row;
  }
}
