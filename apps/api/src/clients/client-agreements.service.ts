import type { ReadStream } from 'node:fs';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  agreementFeeModelError,
  canSeeClientFee,
  commercialTermsError,
  type ClientCommercialModel,
  type ClientServiceType,
  type StaffingFeeBase,
} from '@fa/shared';
import {
  commercialEditRows,
  writeCommercialEdits,
} from './client-commercial-edits.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  storedFileName,
  type UploadedResume,
} from '../candidates/resume-file.js';
import { deployedOn } from '../common/deployed-on.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { FileStorageService } from '../common/file-storage.service.js';
import {
  agreementClientScope,
  clientAgreementScope,
} from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  agreementType,
  AGREEMENT_MAX_BYTES,
} from '../vendors/agreement-file.js';
import { AGREEMENT_TOO_LARGE } from '../vendors/agreement-upload.interceptor.js';
import { agreementExpiry } from './agreement-expiry.js';
import type {
  ClientAgreementPage,
  ClientAgreementResponse,
  ClientAgreementVersionPage,
  ClientAgreementVersionResponse,
} from './dto/client-agreement.response.js';
import type { CreateClientAgreementDto } from './dto/create-client-agreement.dto.js';
import type { ListClientAgreementsQuery } from './dto/list-client-agreements.query.js';
import type { UpdateClientAgreementDto } from './dto/update-client-agreement.dto.js';
import { shortfallOf } from './headcount-commitment.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';
import { LimitsService } from '../limits/limits.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

interface AgreementTermFields {
  serviceType: ClientServiceType | null;
  commercialModel: ClientCommercialModel | null;
  feePaise: number | null;
  feeBasisPoints: number | null;
  minFeePaise: number | null;
  feeBase: StaffingFeeBase | null;
}

const AGREEMENT_TERM_KEYS = [
  'serviceType',
  'commercialModel',
  'feePaise',
  'feeBasisPoints',
  'minFeePaise',
  'feeBase',
] as const;

/** No terms: the "before" of a new agreement and of one that does not price anything yet (T-2052). */
const NO_TERMS: AgreementTermFields = {
  serviceType: null,
  commercialModel: null,
  feePaise: null,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
};

/**
 * The commercial edit rows of an agreement write (T-1914, T-2052, D-2171). Only an ACTIVE agreement prices its service
 * (T-1920), so when the status moves into or out of ACTIVE the inactive side counts as no terms: activating a draft with
 * terms, or ending an active one, is a commercial change. Otherwise any change of the terms is one, as before.
 */
function agreementEditRows(
  before: AgreementTermFields,
  beforeActive: boolean,
  after: AgreementTermFields,
  afterActive: boolean,
) {
  const crossing = beforeActive !== afterActive;
  return commercialEditRows(
    crossing && !beforeActive ? NO_TERMS : before,
    crossing && !afterActive ? NO_TERMS : after,
    AGREEMENT_TERM_KEYS,
    'agreement.',
  );
}

/**
 * The service type and fee terms of an agreement, checked as a whole (T-1913, D-1913): a fee model needs a service type
 * that suits it, the same `commercialTermsError` as the client's own terms must pass, and with no model no fee figure is kept.
 */
export function agreementTerms(t: AgreementTermFields): AgreementTermFields {
  if (t.serviceType === 'BOTH') {
    throw new BadRequestException(
      'An agreement covers one service. Choose recruitment or payroll staffing.',
    );
  }
  if (t.commercialModel === 'SLAB' || t.commercialModel === 'MILESTONE') {
    throw new BadRequestException(
      'Slab and milestone fees stay on the client. Choose another fee model.',
    );
  }
  if (t.commercialModel === null) {
    if (
      t.feePaise !== null ||
      t.feeBasisPoints !== null ||
      t.minFeePaise !== null ||
      t.feeBase !== null
    ) {
      throw new BadRequestException('Choose a fee model for these fee terms.');
    }
    return t;
  }
  const modelProblem = agreementFeeModelError(t.serviceType, t.commercialModel);
  if (modelProblem) throw new BadRequestException(modelProblem);
  const problem = commercialTermsError({
    model: t.commercialModel,
    feePaise: t.feePaise,
    feeBasisPoints: t.feeBasisPoints,
    minFeePaise: t.minFeePaise,
    feeBase: t.feeBase,
    slabs: [],
    milestones: [],
  });
  if (problem) throw new BadRequestException(problem);
  return t;
}

const AGREEMENT_NOT_FOUND = 'This agreement was not found.';
/** Largest value of the `version` Int column. */
const MAX_VERSION = 2_147_483_647;
const VERSION_NOT_FOUND = 'This version was not found.';
const NO_FILE = 'Choose the agreement file to upload.';
const EMPTY_FILE = 'The agreement file is empty.';
const WRONG_TYPE = 'The agreement must be a PDF file.';
const EXPIRY_BEFORE_START =
  'The expiry date cannot be before the effective date.';

const VERSION_SELECT = {
  id: true,
  version: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  uploadedAt: true,
  uploadedBy: { select: { id: true, name: true } },
} satisfies Prisma.ClientAgreementVersionSelect;

type VersionRow = Prisma.ClientAgreementVersionGetPayload<{
  select: typeof VERSION_SELECT;
}>;

/** The columns of an agreement with how many people are deployed on it today (`deployedOn`). */
export function agreementSelect(today = indiaDay(new Date())) {
  return {
    id: true,
    clientId: true,
    kind: true,
    title: true,
    status: true,
    effectiveOn: true,
    expiresOn: true,
    renewalStatus: true,
    committedHeadcount: true,
    serviceType: true,
    commercialModel: true,
    feePaise: true,
    feeBasisPoints: true,
    minFeePaise: true,
    feeBase: true,
    archivedAt: true,
    _count: {
      select: {
        versions: true,
        deployments: { where: deployedOn(today) },
      },
    },
    versions: {
      select: VERSION_SELECT,
      orderBy: { version: 'desc' },
      take: 1,
    },
  } satisfies Prisma.ClientAgreementSelect;
}

const EDITABLE_SELECT = {
  title: true,
  serviceType: true,
  commercialModel: true,
  feePaise: true,
  feeBasisPoints: true,
  minFeePaise: true,
  feeBase: true,
  status: true,
  effectiveOn: true,
  expiresOn: true,
  renewalStatus: true,
} satisfies Prisma.ClientAgreementSelect;

/** What a write needs to know about the agreement it is about to change. */
export type EditableAgreement = Prisma.ClientAgreementGetPayload<{
  select: typeof EDITABLE_SELECT;
}>;

export type AgreementRow = Prisma.ClientAgreementGetPayload<{
  select: ReturnType<typeof agreementSelect>;
}>;

export type ClientAgreementDownload = {
  stream: ReadStream;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

function toVersion(row: VersionRow): ClientAgreementVersionResponse {
  return { ...row, uploadedAt: row.uploadedAt.toISOString() };
}

/**
 * A client's agreements (T-832, F-099, D-225 to D-227): MSA and addenda with dates, a status and
 * versioned PDF files. Reads follow `agreementClientScope` (Owner and Accounts all, Manager own
 * clients, TL their Manager's); writes are Owner and Manager (route rule) on an active client in
 * scope. Out of scope is 404. Files go through `FileStorageService` under the vendor agreement
 * rules (PDF, 2 MB); a new version never replaces or deletes an older file.
 */
@Injectable()
export class ClientAgreementsService {
  private readonly logger = new Logger(ClientAgreementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly settings: AppSettingsService,
    private readonly limits: LimitsService,
  ) {}

  private async respond(
    caller: Pick<Caller, 'agencyId' | 'role'>,
    row: AgreementRow,
  ): Promise<ClientAgreementResponse> {
    const windowDays = await this.settings.get(
      'clients.contractAlertDays',
      caller.agencyId,
    );
    return this.toResponse(
      row,
      indiaDay(new Date()),
      windowDays,
      canSeeClientFee(caller.role),
    );
  }

  toResponse(
    row: AgreementRow,
    today: string,
    windowDays: number,
    showFee: boolean,
  ): ClientAgreementResponse {
    const { _count, versions, ...rest } = row;
    return {
      ...rest,
      // Contract rates are client revenue: only the roles that see the client's own fee see them (D-1762, T-1913).
      ...(showFee
        ? {}
        : {
            commercialModel: null,
            feePaise: null,
            feeBasisPoints: null,
            minFeePaise: null,
            feeBase: null,
          }),
      effectiveOn: fromDbDate(row.effectiveOn),
      expiresOn: fromDbDate(row.expiresOn),
      expiry: agreementExpiry(row, today, windowDays),
      deployedHeadcount: _count.deployments,
      underCommitmentBy: shortfallOf(
        row.committedHeadcount,
        _count.deployments,
      ),
      versionCount: _count.versions,
      currentVersion: versions[0] ? toVersion(versions[0]) : null,
      archivedAt: row.archivedAt?.toISOString() ?? null,
    };
  }

  /** Agreements of a client in scope, newest effective date first. */
  async list(
    caller: Caller,
    clientId: string,
    query: ListClientAgreementsQuery,
  ): Promise<ClientAgreementPage> {
    await this.visibleClient(caller, clientId, false);
    const filters: Prisma.ClientAgreementWhereInput[] = [
      clientAgreementScope(caller),
      { clientId },
    ];
    if (!query.archived) filters.push({ archivedAt: null });
    if (query.kind) filters.push({ kind: query.kind });
    if (query.status) filters.push({ status: query.status });
    if (query.q) {
      filters.push({ title: { contains: query.q, mode: 'insensitive' } });
    }
    const where: Prisma.ClientAgreementWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientAgreement.findMany({
        where,
        select: agreementSelect(),
        orderBy: [
          { effectiveOn: 'desc' },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        ...pageArgs(query),
      }),
      this.prisma.clientAgreement.count({ where }),
    ]);
    const today = indiaDay(new Date());
    const windowDays = await this.settings.get(
      'clients.contractAlertDays',
      caller.agencyId,
    );
    return {
      items: rows.map((row) =>
        this.toResponse(row, today, windowDays, canSeeClientFee(caller.role)),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    clientId: string,
    dto: CreateClientAgreementDto,
  ): Promise<ClientAgreementResponse> {
    this.checkDates(dto.effectiveOn, dto.expiresOn ?? null);
    const terms = agreementTerms({
      serviceType: dto.serviceType ?? null,
      commercialModel: dto.commercialModel ?? null,
      feePaise: dto.feePaise ?? null,
      feeBasisPoints: dto.feeBasisPoints ?? null,
      minFeePaise: dto.minFeePaise ?? null,
      feeBase: dto.feeBase ?? null,
    });
    await this.visibleClient(caller, clientId, true);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      // The check above ran before the lock; the client may have moved to another manager.
      await this.visibleClient(caller, clientId, true, tx);
      // New terms are a commercial change against none: an approved client goes back to pending (T-2052, D-2171).
      await writeCommercialEdits(tx, {
        clientId,
        rows: agreementEditRows(NO_TERMS, false, terms, true),
        reason: `Agreement: ${dto.title}`,
        changedById: caller.id,
      });
      return tx.clientAgreement.create({
        data: {
          clientId,
          kind: dto.kind,
          title: dto.title,
          status: dto.status,
          effectiveOn: toDbDate(dto.effectiveOn),
          expiresOn: toDbDate(dto.expiresOn ?? null),
          committedHeadcount: dto.committedHeadcount ?? null,
          ...terms,
        },
        select: agreementSelect(),
      });
    });
    return this.respond(caller, row);
  }

  async update(
    caller: Caller,
    clientId: string,
    id: string,
    dto: UpdateClientAgreementDto,
  ): Promise<ClientAgreementResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      const current = await this.editable(caller, clientId, id, tx);
      const effectiveOn = dto.effectiveOn ?? fromDbDate(current.effectiveOn);
      const expiresOn =
        dto.expiresOn === undefined
          ? fromDbDate(current.expiresOn)
          : dto.expiresOn;
      this.checkDates(effectiveOn, expiresOn);
      // A field the body leaves out keeps its value; the result is checked as a whole (T-1913, D-1913).
      const pick = <K extends keyof AgreementTermFields>(key: K) =>
        dto[key] === undefined ? current[key] : (dto[key] ?? null);
      const next = agreementTerms({
        serviceType: pick('serviceType'),
        commercialModel: pick('commercialModel'),
        feePaise: pick('feePaise'),
        feeBasisPoints: pick('feeBasisPoints'),
        minFeePaise: pick('minFeePaise'),
        feeBase: pick('feeBase'),
      });
      const rows = agreementEditRows(
        current,
        current.status === 'ACTIVE',
        next,
        (dto.status ?? current.status) === 'ACTIVE',
      );
      // An approved client goes back to pending (T-2052, D-2171).
      await writeCommercialEdits(tx, {
        clientId,
        rows,
        reason: `Agreement: ${dto.title ?? current.title}`,
        changedById: caller.id,
      });
      return tx.clientAgreement.update({
        where: { id },
        data: {
          ...next,
          kind: dto.kind,
          title: dto.title,
          status: dto.status,
          effectiveOn: toDbDate(effectiveOn),
          expiresOn: toDbDate(expiresOn),
          committedHeadcount: dto.committedHeadcount,
        },
        select: agreementSelect(),
      });
    });
    return this.respond(caller, row);
  }

  /** Archives an agreement (never deletes). Its files and versions stay. */
  async archive(
    caller: Caller,
    clientId: string,
    id: string,
  ): Promise<ClientAgreementResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      const current = await this.editable(caller, clientId, id, tx);
      // An archived agreement prices nothing, so archiving an ACTIVE one with terms is a commercial change (T-2507, D-2171).
      await writeCommercialEdits(tx, {
        clientId,
        rows:
          current.status === 'ACTIVE'
            ? agreementEditRows(current, true, NO_TERMS, false)
            : [],
        reason: `Agreement archived: ${current.title}`,
        changedById: caller.id,
      });
      return tx.clientAgreement.update({
        where: { id },
        data: { archivedAt: new Date(), archivedById: caller.id },
        select: agreementSelect(),
      });
    });
    return this.respond(caller, row);
  }

  /** Every file of an agreement, newest first. */
  async versions(
    caller: Caller,
    clientId: string,
    id: string,
    query: PaginationQuery,
  ): Promise<ClientAgreementVersionPage> {
    await this.visibleAgreement(caller, clientId, id);
    const where: Prisma.ClientAgreementVersionWhereInput = { agreementId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientAgreementVersion.findMany({
        where,
        select: VERSION_SELECT,
        orderBy: { version: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.clientAgreementVersion.count({ where }),
    ]);
    return {
      items: rows.map(toVersion),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Adds a file as the next version (see `addVersion`). */
  async upload(
    caller: Caller,
    clientId: string,
    id: string,
    file: UploadedResume | undefined,
  ): Promise<ClientAgreementVersionResponse> {
    const { version } = await this.addVersion(caller, clientId, id, file);
    return version;
  }

  /**
   * Adds a file as the next version. The file is written first; the row is added under the
   * client's row lock (so two uploads get two numbers), and a failed add deletes the file, so no
   * row points at a missing file and no file is left without a row. `alsoInTx` runs in the same
   * transaction after the row is added (the renewal changes the dates there); if it throws, the
   * version is not added and the file is removed.
   */
  async addVersion<T = undefined>(
    caller: Caller,
    clientId: string,
    id: string,
    file: UploadedResume | undefined,
    alsoInTx?: (
      tx: Prisma.TransactionClient,
      added: { version: number; before: EditableAgreement },
    ) => Promise<T>,
  ): Promise<{ version: ClientAgreementVersionResponse; result: T }> {
    await this.editable(caller, clientId, id);
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    if (file.size > AGREEMENT_MAX_BYTES) {
      throw new BadRequestException(AGREEMENT_TOO_LARGE);
    }
    const type = agreementType(file);
    if (!type) throw new BadRequestException(WRONG_TYPE);

    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    try {
      const done = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, clientId);
        const before = await this.editable(caller, clientId, id, tx);
        await this.limits.assertWithin(
          tx,
          caller.agencyId,
          'STORAGE_BYTES',
          file.size,
        );
        const last = await tx.clientAgreementVersion.aggregate({
          where: { agreementId: id },
          _max: { version: true },
        });
        const row = await tx.clientAgreementVersion.create({
          data: {
            agreementId: id,
            version: (last._max.version ?? 0) + 1,
            fileKey: key,
            fileName: storedFileName(
              file.originalname,
              type.extension,
              'agreement',
            ),
            mimeType: type.mimeType,
            sizeBytes: file.size,
            uploadedById: caller.id,
          },
          select: VERSION_SELECT,
        });
        const result = alsoInTx
          ? await alsoInTx(tx, { version: row.version, before })
          : (undefined as T);
        return { row, result };
      });
      return { version: toVersion(done.row), result: done.result };
    } catch (error) {
      await this.removeQuietly(key);
      throw error;
    }
  }

  /** One agreement as the API answers it, read fresh (after a write that changed more than the row it returned). */
  async respondTo(
    caller: Caller,
    clientId: string,
    id: string,
  ): Promise<ClientAgreementResponse> {
    const row = await this.prisma.clientAgreement.findFirst({
      where: { AND: [{ id, clientId }, clientAgreementScope(caller)] },
      select: agreementSelect(),
    });
    if (!row) throw new NotFoundException(AGREEMENT_NOT_FOUND);
    return this.respond(caller, row);
  }

  /** One version's file (any version, archived agreement or client included), opened for streaming. */
  async download(
    caller: Caller,
    clientId: string,
    id: string,
    version: number,
  ): Promise<ClientAgreementDownload> {
    // A version is an Int column: a number outside it can have no row (and would fail the query).
    if (version < 1 || version > MAX_VERSION) {
      throw new NotFoundException(VERSION_NOT_FOUND);
    }
    await this.visibleAgreement(caller, clientId, id);
    const row = await this.prisma.clientAgreementVersion.findUnique({
      where: { agreementId_version: { agreementId: id, version } },
      select: { id: true, fileKey: true, fileName: true, mimeType: true },
    });
    if (!row) throw new NotFoundException(VERSION_NOT_FOUND);
    const file = await this.storage.read(row.fileKey);
    if (!file) {
      // The row points at a file that is gone (restored DB without the volume, or a manual delete).
      this.logger.error(`Agreement file missing for ${id} version ${version}.`);
      throw new NotFoundException(VERSION_NOT_FOUND);
    }
    // A client agreement file downloaded (T-2211f, D-22211f): the version row in `recordId`.
    try {
      await recordSensitiveRead(
        this.prisma,
        caller.id,
        'CLIENT_AGREEMENT',
        { clientId },
        row.id,
      );
    } catch (error) {
      // The audit row failed, so the file is not served: close the stream rather than leak the open handle.
      file.stream.destroy();
      throw error;
    }
    return {
      stream: file.stream,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: file.size,
    };
  }

  private checkDates(effectiveOn: string, expiresOn: string | null) {
    if (expiresOn !== null && expiresOn < effectiveOn) {
      throw new BadRequestException(EXPIRY_BEFORE_START);
    }
  }

  /** 404 unless the client is in scope (and, for writes, not archived). */
  private async visibleClient(
    caller: Caller,
    clientId: string,
    forWrite: boolean,
    db: Pick<Prisma.TransactionClient, 'client'> = this.prisma,
  ) {
    const row = await db.client.findFirst({
      where: {
        AND: [
          { id: clientId },
          agreementClientScope(caller),
          forWrite ? { archivedAt: null } : {},
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }

  /** An agreement of the client in scope, archived or not, or 404. */
  private async visibleAgreement(caller: Caller, clientId: string, id: string) {
    const row = await this.prisma.clientAgreement.findFirst({
      where: { AND: [{ id, clientId }, clientAgreementScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(AGREEMENT_NOT_FOUND);
  }

  /** An active agreement of an active client in scope, or 404. */
  private async editable(
    caller: Caller,
    clientId: string,
    id: string,
    db: Pick<Prisma.TransactionClient, 'clientAgreement'> = this.prisma,
  ): Promise<EditableAgreement> {
    const row = await db.clientAgreement.findFirst({
      where: {
        AND: [
          { id, clientId, archivedAt: null },
          { client: { archivedAt: null } },
          clientAgreementScope(caller),
        ],
      },
      select: EDITABLE_SELECT,
    });
    if (!row) throw new NotFoundException(AGREEMENT_NOT_FOUND);
    return row;
  }

  private async removeQuietly(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete agreement file ${key}: ${(error as Error).message}`,
      );
    }
  }
}
