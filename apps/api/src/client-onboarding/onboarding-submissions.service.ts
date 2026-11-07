import type { ReadStream } from 'node:fs';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ClientsService } from '../clients/clients.service.js';
import { clientOnboardingScope, clientScope } from '../common/data-scope.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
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
   * search. The candidates come from SQL over every client, but only ids; what is returned is read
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
      WHERE lower(regexp_replace(btrim("name"), '[[:space:]]+', ' ', 'g')) = ${name}
         OR (${gstin}::text IS NOT NULL AND upper(btrim("gstin")) = ${gstin})`;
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
    return this.prisma.$transaction(async (tx) => {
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
    });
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
