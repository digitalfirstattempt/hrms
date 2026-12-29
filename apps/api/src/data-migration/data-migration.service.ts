import { inAgency } from '../common/agency.js';
import { indiaDay } from '../common/date-only.js';
import {
  CANDIDATE_IMPORT_SAMPLE_ROWS,
  MANAGEMENT_ROLES,
  RECRUITING_ROLES,
  DATA_MIGRATION_ENTITIES,
  DATA_MIGRATION_ENTITY_LABEL,
  DATA_MIGRATION_EXTERNAL_ID_MAX,
  DATA_MIGRATION_FIELDS,
  suggestMapping,
  type DataMigrationEntity,
  type DataMigrationOutcome,
  type Role,
} from '@fa/shared';
import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { SessionUser } from '../auth/dto/session-user.response.js';
import {
  convertCustomCells,
  convertRow,
} from '../candidate-import/candidate-import-row.js';
import {
  IMPORT_NEEDS_CONSENT_SOURCE,
  IMPORT_ROW_FAILED,
  IMPORT_NO_FILE,
  type UploadedImport,
} from '../candidate-import/candidate-import.service.js';
import {
  readImportFile,
  type ImportFile,
} from '../candidate-import/import-file.js';
import { ImportFileError } from '../candidate-import/import-file-error.js';
import {
  cellsOf,
  padded,
  parseCustomMapping,
  parseImportMapping,
} from '../candidate-import/import-mapping.js';
import { CandidatesService } from '../candidates/candidates.service.js';
import { ClientsService } from '../clients/clients.service.js';
import { PaginationQuery, pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import {
  applyCustomChanges,
  readCustomValues,
  type CustomValues,
  type FieldDef,
} from '../custom-fields/custom-fields.js';
import { liveFieldDefs } from '../custom-fields/custom-fields.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { loadStageNames } from '../pipeline-config/pipeline-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RequirementsService } from '../requirements/requirements.service.js';
import { closeInterviewOnMove } from '../submissions/interview-completed-move.js';
import { moveStage } from '../submissions/stage-move.js';
import {
  NOT_APPROVED,
  NOT_OPEN,
  NO_REQUIREMENT,
  SubmissionsService,
} from '../submissions/submissions.service.js';
import { RUN_SELECT, runPeople, runResponse } from './data-migration-run.js';
import {
  MIGRATION_STAGE_NEEDS_JOB,
  convertClientRow,
  convertRequirementRow,
  convertStage,
  type ClientCells,
  type RequirementCells,
} from './data-migration-rows.js';
import {
  purgedReconciliationCsv,
  reconciliationCsv,
  type StoredOutcome,
} from './data-migration-report.js';
import {
  ListMigrationRunsQuery,
  MigrationImportDto,
} from './dto/data-migration.dto.js';
import type {
  MigrationPreviewResponse,
  MigrationResultResponse,
  MigrationRowResponse,
  MigrationRunPage,
  MigrationSummaryResponse,
} from './dto/data-migration.response.js';

type Caller = SessionUser;

const NOUN: Record<DataMigrationEntity, string> = {
  CLIENT: 'clients',
  REQUIREMENT: 'jobs',
  CANDIDATE: 'candidates',
};

/** What a stored failed row shows instead of a phone, email or pay cell: the run keeps who and why, not the personal data. */
export const MASKED = '(hidden)';
const MASKED_FIELDS = [
  'phone',
  'email',
  'currentCtc',
  'expectedCtc',
  'ownerEmail',
] as const;

/**
 * Positions of the columns that hold personal or pay data, by the Owner's own mapping. A custom column counts whatever
 * its type: a custom value is never copied out of its record (D-22407).
 */
function maskedColumns(
  mapping: Record<string, string>,
  customMapping: Record<string, string>,
  headers: string[],
): Set<number> {
  const set = new Set<number>();
  for (const key of MASKED_FIELDS) {
    const header = mapping[key];
    if (header !== undefined) set.add(headers.indexOf(header));
  }
  for (const header of Object.values(customMapping)) {
    set.add(headers.indexOf(header));
  }
  return set;
}

const MAX_WARNINGS = 20;

/** The text fields update mode may fill, with the word the report uses (D-931). Status, priority and openings have defaults, so they are never "blank". */
const CLIENT_FILL = [
  { key: 'industry', label: 'industry' },
  { key: 'gstin', label: 'GSTIN' },
  { key: 'address', label: 'address' },
  { key: 'city', label: 'city' },
  { key: 'state', label: 'state' },
] as const;
const REQUIREMENT_FILL = [
  { key: 'location', label: 'location' },
  { key: 'description', label: 'description' },
] as const;

function isBlank(value: string | null | undefined): boolean {
  return value === null || value === undefined || value.trim() === '';
}

/** Two source rows with one client name but different ids: both are imported (D-342 never matches by name), the Owner is told. */
export function sameNameWarnings(
  rows: { line: number; cells: Record<string, string> }[],
): string[] {
  const seen = new Map<string, { line: number; id: string }>();
  const warnings: string[] = [];
  for (const { line, cells } of rows) {
    const name = cells.name.trim().toLowerCase();
    if (name === '' || cells.externalId === '') continue;
    const first = seen.get(name);
    if (!first) {
      seen.set(name, { line, id: cells.externalId });
    } else if (
      first.id !== cells.externalId &&
      warnings.length < MAX_WARNINGS
    ) {
      warnings.push(
        `Rows ${first.line} and ${line} have the same client name "${cells.name.trim()}" with different ids. They are imported as two clients.`,
      );
    }
  }
  return warnings;
}

/** The note on the consent row an import records; undo tells it from a row a person added (D-501). */
export const MIGRATION_CONSENT_NOTE = 'Recorded by data migration.';
export const MIGRATION_NOT_FOUND = 'There is no such import.';
export const MIGRATION_ALREADY_IN =
  'This id was imported before, so nothing was added.';
export const MIGRATION_NOTHING_TO_FILL =
  'This id was imported before and nothing in it is blank, so nothing was changed.';
export const MIGRATION_RECORD_GONE =
  'This id was imported before, but its record is archived, so nothing was changed.';
export const MIGRATION_UPDATE_NO_CANDIDATES =
  'Fill-blanks mode covers clients and jobs. A candidate file is only ever added to.';
export const MIGRATION_NEEDS_ID = 'This row has no id from the old system.';
export const MIGRATION_ID_TOO_LONG = `An id can be at most ${DATA_MIGRATION_EXTERNAL_ID_MAX} characters.`;
export const MIGRATION_JOB_FIRST =
  'This job id has not been imported yet. Import the jobs file first.';
export const MIGRATION_STAGE_NOTE = 'Recorded by data migration.';
export const MIGRATION_CLIENT_FIRST =
  'This client id has not been imported yet. Import the clients file first.';

export const NOT_A_MANAGER =
  'No active Manager or Owner has this email. Fix the email, or leave it empty so the Owner runs the client.';
export const NOT_AN_OWNER =
  'No active Manager, Team Lead or Recruiter has this email. Fix the email, or leave it empty so the Owner owns the candidate.';

/** The row's owner email resolved against the allowed people: nobody named = the caller keeps it, an email that matches nobody = the sentence. */
function pickPerson(
  people: Map<string, { id: string; name: string }>,
  email: string | undefined,
  notFound: string,
): { id: string | null; name: string } | { reason: string } {
  if (!email) return { id: null, name: '' };
  const person = people.get(email.toLowerCase());
  return person ?? { reason: notFound };
}

/** A row ready to write: how to check it without writing, how to write it, and what it must not repeat in the file. */
type Prepared = {
  /** Throws the sentence for a 409 or 400 when a dry run (or the write) would refuse the row. */
  check: () => Promise<void>;
  /** Writes the record in the caller's transaction and returns its id. */
  create: (tx: Prisma.TransactionClient) => Promise<string>;
  /** Name of the person the row's owner email resolved to; empty when the row has none. */
  person: string;
  /** Values that must be unique inside the file, each with the word the sentence uses ("phone number"). */
  unique: { key: string; label: string }[];
};

type Prepare = (
  cells: Record<string, string>,
  /** The row's checked custom values, undefined when it fills none. */
  customFields: CustomValues | undefined,
) => Promise<Prepared | { reason: string }>;

/**
 * Agency data migration (T-870, F-137, D-342 to D-344). The Owner imports an export of an old CRM or ATS, one entity
 * at a time. Every row is a normal create through the owning service (`ClientsService`, `RequirementsService`,
 * `CandidatesService`: same DTO rules, same duplicate checks, the Owner as owner), in its own transaction together with
 * the `migration_records` link from the old system's id, so a re-run creates nothing twice and nothing is ever deleted
 * or overwritten. A dry run (`validateOnly`) checks every row and keeps nothing. Each import saves a `migration_runs`
 * row whose counts always add up to the source rows.
 */
@Injectable()
export class DataMigrationService {
  private readonly logger = new Logger(DataMigrationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clients: ClientsService,
    private readonly requirements: RequirementsService,
    private readonly candidates: CandidatesService,
    private readonly submissions: SubmissionsService,
  ) {}

  /** Reads the file and suggests which column fills which field. Writes nothing and keeps nothing. */
  preview(
    entity: DataMigrationEntity,
    file: UploadedImport | undefined,
  ): MigrationPreviewResponse {
    const read = this.read(entity, file);
    return {
      entity,
      format: read.format,
      headers: read.headers,
      sample: read.rows
        .slice(0, CANDIDATE_IMPORT_SAMPLE_ROWS)
        .map((row) => padded(row.fields, read.headers.length)),
      rowCount: read.rows.length,
      suggestedMapping: suggestMapping(
        DATA_MIGRATION_FIELDS[entity],
        read.headers,
      ),
    };
  }

  async run(
    caller: Caller,
    file: UploadedImport | undefined,
    dto: MigrationImportDto,
  ): Promise<MigrationResultResponse> {
    const { entity } = dto;
    const read = this.read(entity, file);
    const fields = DATA_MIGRATION_FIELDS[entity];
    const keys = fields.map((field) => field.key);
    const mapping = parseImportMapping(
      dto.mapping,
      read.headers,
      fields,
      `Choose a column for ${fields
        .filter((field) => field.required)
        .map((field) => field.label.toLowerCase())
        .join(' and for ')}.`,
    );
    if (mapping.consent && !dto.consentSource) {
      throw new BadRequestException(IMPORT_NEEDS_CONSENT_SOURCE);
    }
    const defs = dto.customMapping
      ? await liveFieldDefs(this.prisma, caller, entity)
      : [];
    const customMapping = parseCustomMapping(
      dto.customMapping,
      read.headers,
      defs,
      mapping,
    );
    const customIds = Object.keys(customMapping);
    const validateOnly = dto.validateOnly === true;
    const rows = read.rows.map((row) => ({
      line: row.line,
      fields: row.fields,
      cells: cellsOf(row.fields, mapping, read.headers, keys),
    }));

    const ids = rows
      .map((row) => row.cells.externalId)
      .filter((id) => id !== '' && id.length <= DATA_MIGRATION_EXTERNAL_ID_MAX);
    const linked = await this.linkedRecords(caller, entity, ids);
    const updateExisting = dto.updateExisting === true;
    if (updateExisting && entity === 'CANDIDATE') {
      throw new BadRequestException(MIGRATION_UPDATE_NO_CANDIDATES);
    }
    const prepare = await this.preparer(caller, entity, rows, dto);

    const run = validateOnly
      ? null
      : await this.prisma.migrationRun.create({
          data: {
            entity,
            fileName: (file?.originalname ?? '').slice(0, 200),
            headers: read.headers,
            sourceRows: rows.length,
            createdRows: 0,
            updatedRows: 0,
            skippedRows: 0,
            failedRows: 0,
            outcomes: [],
            createdById: caller.id,
          },
          select: { id: true },
        });

    const results: MigrationRowResponse[] = [];
    const seenId = new Map<string, number>();
    const seenUnique = new Map<string, number>();
    try {
      for (const row of rows) {
        const externalId = row.cells.externalId;
        const record = (
          outcome: DataMigrationOutcome,
          reason = '',
          person = '',
        ): void => {
          results.push({
            row: row.line,
            externalId,
            outcome,
            reason,
            person,
            cells:
              outcome === 'FAILED'
                ? padded(row.fields, read.headers.length)
                : [],
          });
        };
        if (externalId === '') {
          record('FAILED', MIGRATION_NEEDS_ID);
          continue;
        }
        if (externalId.length > DATA_MIGRATION_EXTERNAL_ID_MAX) {
          record('FAILED', MIGRATION_ID_TOO_LONG);
          continue;
        }
        const idAt = seenId.get(externalId);
        if (idAt !== undefined) {
          record('FAILED', `This id is already on row ${idAt} of this file.`);
          continue;
        }
        seenId.set(externalId, row.line);
        const linkedRecordId = linked.get(externalId);
        if (linkedRecordId !== undefined && !updateExisting) {
          record('SKIPPED', MIGRATION_ALREADY_IN);
          continue;
        }
        // The custom columns are checked by the form's rules (D-950): the first wrong one fails only this row.
        const custom = convertCustomCells(
          defs,
          cellsOf(row.fields, customMapping, read.headers, customIds),
        );
        if ('reason' in custom) {
          record('FAILED', custom.reason);
          continue;
        }
        const customFields =
          Object.keys(custom.values).length > 0 ? custom.values : undefined;
        if (linkedRecordId !== undefined) {
          try {
            const filled = await this.fillBlanks(
              caller,
              entity,
              linkedRecordId,
              row.cells,
              { defs, values: customFields },
              !validateOnly,
            );
            if ('reason' in filled) {
              record('FAILED', filled.reason);
            } else if (filled.fields.length === 0) {
              record(
                'SKIPPED',
                filled.gone ? MIGRATION_RECORD_GONE : MIGRATION_NOTHING_TO_FILL,
              );
            } else {
              record('UPDATED', `Filled: ${filled.fields.join(', ')}.`);
            }
          } catch (error) {
            this.logger.error(
              `Migration row ${row.line} failed: ${error instanceof Error ? error.name : 'unknown error'}`,
            );
            record('FAILED', IMPORT_ROW_FAILED);
          }
          continue;
        }
        try {
          const prepared = await prepare(row.cells, customFields);
          if ('reason' in prepared) {
            record('FAILED', prepared.reason);
            continue;
          }
          const repeat = prepared.unique.find(({ key }) => seenUnique.has(key));
          if (repeat) {
            record(
              'FAILED',
              `This ${repeat.label} is already on row ${seenUnique.get(repeat.key)} of this file.`,
            );
            continue;
          }
          if (run === null) {
            await prepared.check();
          } else {
            await this.prisma.$transaction(async (tx) => {
              const recordId = await prepared.create(tx);
              await tx.migrationRecord.create({
                data: {
                  entity,
                  externalId,
                  recordId,
                  runId: run.id,
                  agencyId: caller.agencyId,
                  // After the record's last write, so a later write to it shows as after this (undo, D-501).
                  settledAt: new Date(),
                },
              });
            });
          }
          for (const { key } of prepared.unique) {
            seenUnique.set(key, row.line);
          }
          record('CREATED', '', prepared.person);
        } catch (error) {
          if (error instanceof HttpException && error.getStatus() < 500) {
            record('FAILED', error.message);
          } else if (
            isUniqueViolation(error) &&
            (await this.isLinked(caller, entity, externalId))
          ) {
            // A second import of the same id won the race.
            record('SKIPPED', MIGRATION_ALREADY_IN);
          } else {
            // Rows before this one are saved: report this row and go on, never a 500 with no report.
            this.logger.error(
              `Migration row ${row.line} failed: ${error instanceof Error ? error.name : 'unknown error'}`,
            );
            record('FAILED', IMPORT_ROW_FAILED);
          }
        }
      }
    } finally {
      if (run) {
        await this.saveRun(
          run.id,
          results,
          maskedColumns(mapping, customMapping, read.headers),
        );
      }
    }

    const count = (outcome: DataMigrationOutcome) =>
      results.filter((r) => r.outcome === outcome).length;
    return {
      validateOnly,
      entity,
      runId: run?.id ?? null,
      total: rows.length,
      created: count('CREATED'),
      updated: count('UPDATED'),
      skipped: count('SKIPPED'),
      failed: count('FAILED'),
      warnings: entity === 'CLIENT' ? sameNameWarnings(rows) : [],
      rows: results,
    };
  }

  async runs(
    caller: Caller,
    query: ListMigrationRunsQuery,
  ): Promise<MigrationRunPage> {
    const where: Prisma.MigrationRunWhereInput = {
      createdBy: inAgency(caller),
      ...(query.entity && { entity: query.entity }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.migrationRun.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: RUN_SELECT,
        ...pageArgs(query as PaginationQuery),
      }),
      this.prisma.migrationRun.count({ where }),
    ]);
    const people = await runPeople(
      this.prisma,
      rows.map((row) => row.id),
    );
    return {
      items: rows.map((row) => runResponse(row, people.get(row.id))),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** What each kind of record looks like across every import so far: imports, source rows, outcomes and ids now linked. */
  async summary(caller: Caller): Promise<MigrationSummaryResponse> {
    const [sums, linked] = await this.prisma.$transaction([
      this.prisma.migrationRun.groupBy({
        by: ['entity'],
        where: { createdBy: inAgency(caller) },
        orderBy: { entity: 'asc' },
        _count: { _all: true },
        _sum: {
          sourceRows: true,
          createdRows: true,
          skippedRows: true,
          failedRows: true,
        },
      }),
      this.prisma.migrationRecord.groupBy({
        by: ['entity'],
        where: { releasedAt: null, agencyId: caller.agencyId },
        orderBy: { entity: 'asc' },
        _count: { _all: true },
      }),
    ]);
    return {
      items: DATA_MIGRATION_ENTITIES.map((entity) => {
        const sum = sums.find((s) => s.entity === entity);
        return {
          entity,
          runs: sum?._count._all ?? 0,
          sourceRows: sum?._sum.sourceRows ?? 0,
          created: sum?._sum.createdRows ?? 0,
          skipped: sum?._sum.skippedRows ?? 0,
          failed: sum?._sum.failedRows ?? 0,
          linked: linked.find((l) => l.entity === entity)?._count._all ?? 0,
        };
      }),
    };
  }

  /** The reconciliation report of one saved import as CSV text, with the file name to offer. */
  async report(
    caller: Caller,
    id: string,
  ): Promise<{ fileName: string; csv: string }> {
    const run = await this.prisma.migrationRun.findFirst({
      where: { id, createdBy: inAgency(caller) },
      select: {
        entity: true,
        headers: true,
        outcomes: true,
        outcomesPurgedAt: true,
        sourceRows: true,
        createdRows: true,
        updatedRows: true,
        skippedRows: true,
        failedRows: true,
        createdAt: true,
      },
    });
    if (!run) throw new NotFoundException(MIGRATION_NOT_FOUND);
    const outcomes = run.outcomes as unknown as StoredOutcome[];
    const day = indiaDay(run.createdAt);
    const fileName = `migration-${DATA_MIGRATION_ENTITY_LABEL[run.entity].toLowerCase()}-${day}.csv`;
    if (run.outcomesPurgedAt) {
      return {
        fileName,
        csv: purgedReconciliationCsv(run.headers, run.outcomesPurgedAt, {
          sourceRows: run.sourceRows,
          created: run.createdRows,
          updated: run.updatedRows,
          skipped: run.skippedRows,
          failed: run.failedRows,
        }),
      };
    }
    return {
      fileName,
      csv: reconciliationCsv(
        run.headers,
        outcomes,
        run.sourceRows,
        run.entity === 'CLIENT' ? 'Manager' : 'Owner',
      ),
    };
  }

  /**
   * The active people the file's owner emails name, by lower-case email (one read for the whole file). Emails are stored in
   * lower case (`users.email`). Only the `roles` allowed for this entity count; anyone else is "not found" to the row.
   */
  private async people(
    caller: Caller,
    rows: { cells: Record<string, string> }[],
    roles: readonly Role[],
  ): Promise<Map<string, { id: string; name: string }>> {
    const emails = [
      ...new Set(
        rows
          .map((row) => row.cells.ownerEmail?.toLowerCase() ?? '')
          .filter((email) => email !== ''),
      ),
    ];
    if (emails.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: {
        ...inAgency(caller),
        email: { in: emails },
        role: { in: [...roles] },
        archivedAt: null,
      },
      select: { id: true, name: true, email: true },
    });
    return new Map(users.map((u) => [u.email, { id: u.id, name: u.name }]));
  }

  /** The strategy for one entity: turns a row's cells into a `Prepared` write, or the sentence that refuses it. */
  private async preparer(
    caller: Caller,
    entity: DataMigrationEntity,
    rows: { cells: Record<string, string> }[],
    dto: MigrationImportDto,
  ): Promise<Prepare> {
    if (entity === 'CLIENT') {
      const managers = await this.people(caller, rows, MANAGEMENT_ROLES);
      return async (cells, customFields) => {
        const converted = await convertClientRow(cells as ClientCells);
        if ('reason' in converted) return converted;
        const manager = pickPerson(managers, cells.ownerEmail, NOT_A_MANAGER);
        if ('reason' in manager) return manager;
        // ClientsService.create applies the same manager rules as POST /clients (D-016).
        const dto = {
          ...converted.dto,
          ...(manager.id && { managerId: manager.id }),
          ...(customFields && { customFields }),
        };
        return {
          check: async () => undefined,
          // A client from the old system is already working: it starts approved (T-2052, D-2171).
          create: async (tx) =>
            (await this.clients.create(caller, dto, tx, true)).id,
          person: manager.name,
          unique: [],
        };
      };
    }
    if (entity === 'REQUIREMENT') {
      const clientIds = await this.linkedRecords(
        caller,
        'CLIENT',
        rows.map((row) => row.cells.clientExternalId).filter((id) => id !== ''),
      );
      return async (cells, customFields) => {
        const clientId = clientIds.get(cells.clientExternalId);
        if (!clientId) return { reason: MIGRATION_CLIENT_FIRST };
        const converted = await convertRequirementRow(
          cells as RequirementCells,
          clientId,
        );
        if ('reason' in converted) return converted;
        return {
          check: async () => {
            const client = await this.prisma.client.findFirst({
              where: { id: clientId, ...inAgency(caller), archivedAt: null },
              select: { id: true },
            });
            if (!client) {
              throw new BadRequestException('Choose an active client.');
            }
          },
          create: async (tx) =>
            (
              await this.requirements.create(
                caller,
                { ...converted.dto, ...(customFields && { customFields }) },
                tx,
              )
            ).id,
          person: '',
          unique: [],
        };
      };
    }
    const owners = await this.people(caller, rows, RECRUITING_ROLES);
    const jobIds = await this.linkedRecords(
      caller,
      'REQUIREMENT',
      rows
        .map((row) => row.cells.jobExternalId ?? '')
        .filter((id) => id !== ''),
    );
    const nameOf = await loadStageNames(this.prisma, caller.agencyId);
    return async (cells, customFields) => {
      const converted = await convertRow({
        ...cells,
      } as Parameters<typeof convertRow>[0]);
      if ('reason' in converted) return converted;
      const owner = pickPerson(owners, cells.ownerEmail, NOT_AN_OWNER);
      if ('reason' in owner) return owner;
      const { dto: candidate, consent } = converted;
      // A job id and a stage become a submission through SubmissionsService (T-1030, D-962); a bad one fails the whole row.
      const jobExternalId = cells.jobExternalId ?? '';
      const stage = convertStage(cells.stage ?? '', nameOf);
      if (typeof stage === 'object') return stage;
      if (jobExternalId === '' && (cells.stage ?? '') !== '') {
        return { reason: MIGRATION_STAGE_NEEDS_JOB };
      }
      const requirementId =
        jobExternalId === '' ? null : jobIds.get(jobExternalId);
      if (requirementId === undefined) return { reason: MIGRATION_JOB_FIRST };
      return {
        check: async () => {
          await this.candidates.assertUnique(
            caller.agencyId,
            candidate.phone,
            candidate.email,
          );
          if (requirementId) await this.assertJobOpen(caller, requirementId);
        },
        create: async (tx) => {
          const saved = await this.candidates.create(
            { id: owner.id ?? caller.id, agencyId: caller.agencyId },
            { ...candidate, ...(customFields && { customFields }) },
            tx,
          );
          if (consent && dto.consentSource) {
            await tx.candidateConsentEvent.create({
              data: {
                candidateId: saved.id,
                purpose: 'PROCESSING',
                status: 'GRANTED',
                source: dto.consentSource,
                note: MIGRATION_CONSENT_NOTE,
                recordedById: caller.id,
              },
            });
          }
          if (requirementId) {
            const submission = await this.submissions.create(
              caller,
              { candidateId: saved.id, requirementId },
              tx,
            );
            if (stage !== 'INTERESTED') {
              // History, not a live move: no payout, incentive or notice (D-962).
              await moveStage(tx, {
                submissionId: submission.id,
                from: 'INTERESTED',
                to: stage,
                changedById: caller.id,
                note: MIGRATION_STAGE_NOTE,
              });
              // An attended candidate is on Lineups, so it needs an outcome (T-2521); there is no round to close.
              if (stage === 'INTERVIEW_COMPLETED') {
                await closeInterviewOnMove(tx, {
                  submissionId: submission.id,
                  from: 'INTERESTED',
                  to: stage,
                  status: null,
                  changedById: caller.id,
                  note: MIGRATION_STAGE_NOTE,
                  now: new Date(),
                });
              }
            }
          }
          return saved.id;
        },
        person: owner.name,
        unique: [
          { key: `phone:${candidate.phone}`, label: 'phone number' },
          ...(candidate.email
            ? [{ key: `email:${candidate.email}`, label: 'email' }]
            : []),
        ],
      };
    };
  }

  /** The dry-run twin of `SubmissionsService.create`'s job checks, with its own sentences, so a preview names a closed or unapproved job. */
  private async assertJobOpen(
    caller: Caller,
    requirementId: string,
  ): Promise<void> {
    const job = await this.prisma.requirement.findFirst({
      where: {
        id: requirementId,
        client: { ...inAgency(caller), archivedAt: null },
        archivedAt: null,
      },
      select: { status: true, approvalStatus: true },
    });
    if (!job) throw new BadRequestException(NO_REQUIREMENT);
    if (job.status !== 'OPEN') throw new BadRequestException(NOT_OPEN);
    if (job.approvalStatus !== 'APPROVED') {
      throw new BadRequestException(NOT_APPROVED);
    }
  }

  /**
   * Update mode (T-1032, D-931): fills the blank fields of an already linked client or job from the row, and nothing else.
   * A field with a value is never touched, a blank cell never clears anything. `apply = false` (dry run) only reports.
   * Returns the labels of the fields filled, or the sentence that refuses the row.
   */
  private async fillBlanks(
    caller: Caller,
    entity: DataMigrationEntity,
    recordId: string,
    cells: Record<string, string>,
    custom: { defs: FieldDef[]; values: CustomValues | undefined },
    apply: boolean,
  ): Promise<{ fields: string[]; gone: boolean } | { reason: string }> {
    return this.prisma.$transaction(async (db) => {
      if (entity === 'CLIENT') {
        const converted = await convertClientRow(cells as ClientCells);
        if ('reason' in converted) return converted;
        const current = await db.client.findFirst({
          where: { id: recordId, ...inAgency(caller), archivedAt: null },
          select: {
            industry: true,
            gstin: true,
            address: true,
            city: true,
            state: true,
          },
        });
        if (!current) return { fields: [], gone: true };
        const filled: string[] = [];
        for (const { key, label } of CLIENT_FILL) {
          const value = converted.dto[key];
          if (!isBlank(current[key]) || isBlank(value)) continue;
          if (!apply) {
            filled.push(label);
            continue;
          }
          // Blank again at write time, so a value a person typed since the read is never overwritten.
          const { count } = await db.client.updateMany({
            where: {
              id: recordId,
              ...inAgency(caller),
              archivedAt: null,
              OR: [{ [key]: null }, { [key]: '' }],
            },
            data: { [key]: value },
          });
          if (count > 0) filled.push(label);
        }
        filled.push(
          ...(await this.fillCustom(
            db,
            caller,
            'CLIENT',
            recordId,
            custom,
            apply,
          )),
        );
        return { fields: filled, gone: false };
      }
      const current = await db.requirement.findFirst({
        where: { id: recordId, client: inAgency(caller), archivedAt: null },
        select: { clientId: true, location: true, description: true },
      });
      if (!current) return { fields: [], gone: true };
      const converted = await convertRequirementRow(
        cells as RequirementCells,
        current.clientId,
      );
      if ('reason' in converted) return converted;
      const filled: string[] = [];
      for (const { key, label } of REQUIREMENT_FILL) {
        const value = converted.dto[key];
        if (!isBlank(current[key]) || isBlank(value)) continue;
        if (!apply) {
          filled.push(label);
          continue;
        }
        const { count } = await db.requirement.updateMany({
          where: {
            id: recordId,
            client: inAgency(caller),
            archivedAt: null,
            OR: [{ [key]: null }, { [key]: '' }],
          },
          data: { [key]: value },
        });
        if (count > 0) filled.push(label);
      }
      filled.push(
        ...(await this.fillCustom(
          db,
          caller,
          'REQUIREMENT',
          recordId,
          custom,
          apply,
        )),
      );
      return { fields: filled, gone: false };
    });
  }

  /**
   * The custom half of update mode (T-2428): sets the fields the record has no value for, under a row lock so a value
   * a person saves at the same moment is kept. A job's change is logged by field id, as its form does (D-22422).
   * Returns the labels filled.
   */
  private async fillCustom(
    db: Prisma.TransactionClient,
    caller: Caller,
    entity: 'CLIENT' | 'REQUIREMENT',
    recordId: string,
    custom: { defs: FieldDef[]; values: CustomValues | undefined },
    apply: boolean,
  ): Promise<string[]> {
    if (!custom.values) return [];
    const [current] =
      entity === 'CLIENT'
        ? await db.$queryRaw<{ customFields: Prisma.JsonValue }[]>`
            SELECT "customFields" FROM "clients"
            WHERE "id" = ${recordId} AND "agencyId" = ${caller.agencyId} AND "archivedAt" IS NULL
            FOR UPDATE`
        : await db.$queryRaw<{ customFields: Prisma.JsonValue }[]>`
            SELECT r."customFields" FROM "requirements" r
            JOIN "clients" c ON c."id" = r."clientId"
            WHERE r."id" = ${recordId} AND r."archivedAt" IS NULL AND c."agencyId" = ${caller.agencyId}
            FOR UPDATE OF r`;
    if (!current) return [];
    const have = readCustomValues(current.customFields);
    const blanks = Object.fromEntries(
      Object.entries(custom.values).filter(([id]) => !(id in have)),
    );
    const ids = Object.keys(blanks);
    if (ids.length === 0) return [];
    if (apply) {
      const data = {
        customFields: applyCustomChanges(current.customFields, blanks),
      };
      if (entity === 'CLIENT') {
        await db.client.update({
          where: { id: recordId },
          data,
          select: { id: true },
        });
      } else {
        const job = await db.requirement.update({
          where: { id: recordId },
          data,
          select: {
            status: true,
            openings: true,
            priority: true,
            feePaise: true,
            replacementDays: true,
          },
        });
        await db.requirementChange.create({
          data: {
            requirementId: recordId,
            fromStatus: job.status,
            toStatus: job.status,
            fromOpenings: job.openings,
            toOpenings: job.openings,
            fromPriority: job.priority,
            toPriority: job.priority,
            fromFeePaise: job.feePaise,
            toFeePaise: job.feePaise,
            fromReplacementDays: job.replacementDays,
            toReplacementDays: job.replacementDays,
            customFieldIds: ids,
            changedById: caller.id,
          },
        });
      }
    }
    return custom.defs.filter((d) => ids.includes(d.id)).map((d) => d.label);
  }

  /** Old-system ids of this kind that already became a record (one read for the whole file). */
  private async linkedIds(
    caller: Caller,
    entity: DataMigrationEntity,
    externalIds: string[],
  ): Promise<Set<string>> {
    return new Set(
      (await this.linkedRecords(caller, entity, externalIds)).keys(),
    );
  }

  /** Old-system id to record id, for the ids of this kind that are linked. */
  private async linkedRecords(
    caller: Caller,
    entity: DataMigrationEntity,
    externalIds: string[],
  ): Promise<Map<string, string>> {
    if (externalIds.length === 0) return new Map();
    const links = await this.prisma.migrationRecord.findMany({
      where: {
        agencyId: caller.agencyId,
        entity,
        externalId: { in: [...new Set(externalIds)] },
        releasedAt: null,
      },
      select: { externalId: true, recordId: true },
    });
    return new Map(links.map((l) => [l.externalId, l.recordId]));
  }

  private async isLinked(
    caller: Caller,
    entity: DataMigrationEntity,
    externalId: string,
  ): Promise<boolean> {
    return (
      (await this.prisma.migrationRecord.count({
        where: {
          agencyId: caller.agencyId,
          entity,
          externalId,
          releasedAt: null,
        },
      })) > 0
    );
  }

  /** Writes the outcome of every row and the counts that reconcile them. */
  private async saveRun(
    id: string,
    results: MigrationRowResponse[],
    masked: Set<number>,
  ): Promise<void> {
    const count = (outcome: DataMigrationOutcome) =>
      results.filter((r) => r.outcome === outcome).length;
    const counts = {
      finishedAt: new Date(),
      createdRows: count('CREATED'),
      updatedRows: count('UPDATED'),
      skippedRows: count('SKIPPED'),
      failedRows: count('FAILED'),
    };
    // Rows are already committed, so a failed save must not replace the import's own result or error.
    try {
      await this.prisma.migrationRun.update({
        where: { id },
        data: {
          ...counts,
          outcomes: results.map((r) => ({
            ...r,
            cells: r.cells.map((cell, i) =>
              masked.has(i) && cell !== '' ? MASKED : cell,
            ),
          })),
        },
      });
    } catch (error) {
      this.logger.error(
        `Migration run ${id} outcomes not saved: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      try {
        // Keep the counts that reconcile the committed rows even when the row detail cannot be saved.
        await this.prisma.migrationRun.update({
          where: { id },
          data: counts,
        });
      } catch (retryError) {
        this.logger.error(
          `Migration run ${id} counts not saved: ${retryError instanceof Error ? retryError.name : 'unknown error'}`,
        );
      }
    }
  }

  private read(
    entity: DataMigrationEntity,
    file: UploadedImport | undefined,
  ): ImportFile {
    if (!file) throw new BadRequestException(IMPORT_NO_FILE);
    try {
      return readImportFile(file.buffer, NOUN[entity]);
    } catch (error) {
      if (error instanceof ImportFileError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}
