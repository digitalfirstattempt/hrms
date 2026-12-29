import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CUSTOM_FIELD_HIDEABLE_ROLES,
  CUSTOM_FIELDS_MAX_PER_ENTITY,
  isChoiceFieldType,
  isAccounts,
  type CustomFieldEntity,
  type CustomFieldHideableRole,
  type CustomFieldType,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { definitionSnapshot } from './custom-field-trail.js';
import type { FieldDef } from './custom-fields.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CustomFieldPage,
  CustomFieldResponse,
} from './dto/custom-field.response.js';
import type { ListCustomFieldsQuery } from './dto/list-custom-fields.query.js';
import type { CreateCustomFieldDto } from './dto/create-custom-field.dto.js';
import type { UpdateCustomFieldDto } from './dto/update-custom-field.dto.js';

const SELECT = {
  id: true,
  entity: true,
  label: true,
  type: true,
  options: true,
  hint: true,
  sortOrder: true,
  required: true,
  hiddenFromRoles: true,
  requiredAtSubmission: true,
  askOnApplicationForms: true,
} satisfies Prisma.CustomFieldSelect;

type ChangeAction =
  'CREATED' | 'UPDATED' | 'ARCHIVED' | 'RESTORED' | 'REORDERED';

type FieldRow = Prisma.CustomFieldGetPayload<{ select: typeof SELECT }>;

/** The row as the API returns it; `hiddenFromRoles` is shown to the Owner only. */
function toField(row: FieldRow, showHidden: boolean): CustomFieldResponse {
  return {
    ...row,
    hiddenFromRoles: showHidden
      ? CUSTOM_FIELD_HIDEABLE_ROLES.filter((r) =>
          row.hiddenFromRoles.includes(r),
        )
      : [],
  };
}

export const REQUIRED_NOT_HIDDEN =
  'A field that is required at submission cannot be hidden from anyone.';

/**
 * The live fields of one record kind that the caller's role may see, fill in, filter by and map in an import (D-22407):
 * the definitions `normalizeCustomChanges` checks values against. No role counts as seeing every field.
 */
export function liveFieldDefs(
  db: Pick<Prisma.TransactionClient, 'customField'>,
  caller: { agencyId: string; role?: Role },
  entity: CustomFieldEntity,
): Promise<(FieldDef & { required: boolean })[]> {
  return db.customField.findMany({
    where: {
      agencyId: caller.agencyId,
      entity,
      archivedAt: null,
      ...(caller.role && caller.role !== 'BOSS'
        ? { NOT: { hiddenFromRoles: { has: caller.role } } }
        : {}),
    },
    select: {
      id: true,
      label: true,
      type: true,
      options: true,
      required: true,
    },
  });
}

/**
 * The fields of the caller's agency, for one record kind, that `role` may not see (T-990, D-945). The Owner is never
 * hidden from anything.
 */
export async function hiddenFieldIds(
  db: Pick<Prisma.TransactionClient, 'customField'>,
  agencyId: string,
  role: Role | undefined,
  entity: CustomFieldEntity,
): Promise<Set<string>> {
  if (!role || role === 'BOSS') return new Set();
  const rows = await db.customField.findMany({
    where: { agencyId, entity, hiddenFromRoles: { has: role } },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

const ARCHIVED_OWNER_ONLY = 'Only the Owner sees archived fields.';
/** The record kinds Accounts can open, so the only definitions it reads (T-2425, D-22425). */
const ACCOUNTS_ENTITIES: readonly CustomFieldEntity[] = ['CLIENT', 'VENDOR'];
const NOT_ALLOWED = 'You do not have permission to do this.';
export const FIELD_NOT_FOUND = 'This field was not found.';
const FIELD_NULL = 'A field name or choice list cannot be empty.';
export const FIELD_DUPLICATE = 'A field with this name already exists.';
const CHOICE_NEEDS_OPTIONS = 'Give a choice field at least one option.';
const OPTIONS_ONLY_FOR_CHOICE = 'Only a choice field has options.';
const OPTION_TWICE = 'Each option can be listed once.';
export const SUBMISSION_ONLY_CANDIDATE =
  'Only a candidate field can be required at submission.';
export const APPLICATION_ONLY_CANDIDATE =
  'Only a candidate field can be asked on application forms.';
export const REORDER_MISMATCH =
  'List every live field of this record kind, each once.';

type Caller = Pick<SessionUser, 'id' | 'agencyId' | 'role'>;

/** True when two options differ only in case or are equal. */
function hasRepeat(options: string[]): boolean {
  return new Set(options.map((o) => o.toLowerCase())).size !== options.length;
}

function capSentence(): string {
  return `You can have at most ${CUSTOM_FIELDS_MAX_PER_ENTITY} custom fields. Archive one you no longer use first.`;
}

/**
 * The agency's custom field definitions (T-845, F-112, D-322; T-2419, D-22407). Everyone who works on records reads the
 * list (the controller's roles); the Owner adds, edits, orders, archives and restores. One list per agency and record
 * kind (T-1500, D-780): the caller's own. The type never changes; archiving hides the field from forms and keeps every
 * stored value.
 */
@Injectable()
export class CustomFieldsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Live fields of one record kind, in the Owner's order (`sortOrder`, then oldest first). `archived` lists the archived
   * ones instead, for Restore: the Owner only (T-2424a).
   */
  async list(
    caller: Caller,
    entity: CustomFieldEntity,
    query: PaginationQuery & Pick<ListCustomFieldsQuery, 'archived'>,
  ): Promise<CustomFieldPage> {
    if (query.archived && caller.role !== 'BOSS')
      throw new ForbiddenException(ARCHIVED_OWNER_ONLY);
    if (isAccounts(caller.role) && !ACCOUNTS_ENTITIES.includes(entity))
      throw new ForbiddenException(NOT_ALLOWED);
    const where = {
      agencyId: caller.agencyId,
      entity,
      archivedAt: query.archived ? { not: null } : null,
      // A field hidden from the caller's role is not listed at all (T-990, D-945).
      ...(caller.role === 'BOSS'
        ? {}
        : { NOT: { hiddenFromRoles: { has: caller.role } } }),
    } satisfies Prisma.CustomFieldWhereInput;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.customField.findMany({
        where,
        select: SELECT,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.customField.count({ where }),
    ]);
    const showHidden = caller.role === 'BOSS';
    return {
      items: rows.map((row) => toField(row, showHidden)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateCustomFieldDto,
  ): Promise<CustomFieldResponse> {
    const options = dto.options ?? [];
    this.assertOptions(dto.type, options);
    this.assertVisibility(
      dto.entity,
      dto.hiddenFromRoles,
      dto.required,
      dto.requiredAtSubmission,
    );
    this.assertAskable(dto.entity, dto.askOnApplicationForms);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // One writer per agency: the cap, the label check and the write are one unit.
        await this.lockAgencyFields(tx, caller.agencyId);
        await this.assertRoom(tx, caller.agencyId, dto.entity);
        await this.assertLabelFree(tx, caller.agencyId, dto.entity, dto.label);
        const created = await tx.customField.create({
          data: {
            agencyId: caller.agencyId,
            entity: dto.entity,
            label: dto.label,
            type: dto.type,
            options,
            hint: dto.hint ?? null,
            sortOrder: await this.nextSortOrder(
              tx,
              caller.agencyId,
              dto.entity,
            ),
            required: dto.required ?? false,
            hiddenFromRoles: dto.hiddenFromRoles ?? [],
            requiredAtSubmission: dto.requiredAtSubmission ?? false,
            askOnApplicationForms: dto.askOnApplicationForms ?? false,
          },
          select: SELECT,
        });
        await this.logChange(tx, caller, created, 'CREATED', null, created);
        return created;
      });
      return toField(row, true);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(FIELD_DUPLICATE);
      throw error;
    }
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateCustomFieldDto,
  ): Promise<CustomFieldResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lockAgencyFields(tx, caller.agencyId);
        const current = await tx.customField.findFirst({
          where: { id, agencyId: caller.agencyId, archivedAt: null },
          select: SELECT,
        });
        if (!current) throw new NotFoundException(FIELD_NOT_FOUND);
        if (dto.label === null || dto.options === null)
          throw new BadRequestException(FIELD_NULL);
        if (dto.options !== undefined)
          this.assertOptions(current.type, dto.options);
        this.assertVisibility(
          current.entity,
          dto.hiddenFromRoles ?? current.hiddenFromRoles,
          dto.required ?? current.required,
          dto.requiredAtSubmission ?? current.requiredAtSubmission,
        );
        this.assertAskable(current.entity, dto.askOnApplicationForms);
        if (dto.label !== undefined)
          await this.assertLabelFree(
            tx,
            caller.agencyId,
            current.entity,
            dto.label,
            id,
          );
        const updated = await tx.customField.update({
          where: { id },
          data: {
            label: dto.label,
            options: dto.options,
            hint: dto.hint,
            required: dto.required,
            hiddenFromRoles: dto.hiddenFromRoles,
            requiredAtSubmission: dto.requiredAtSubmission,
            askOnApplicationForms: dto.askOnApplicationForms,
          },
          select: SELECT,
        });
        await this.logChange(tx, caller, updated, 'UPDATED', current, updated);
        return updated;
      });
      return toField(row, true);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(FIELD_DUPLICATE);
      throw error;
    }
  }

  /** Archives a field: it leaves the forms, records keep the value. 404 when gone or already archived. */
  async archive(caller: Caller, id: string): Promise<CustomFieldResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      const archivedAt = new Date();
      const { count } = await tx.customField.updateMany({
        where: { id, agencyId: caller.agencyId, archivedAt: null },
        data: { archivedAt },
      });
      if (count === 0) throw new NotFoundException(FIELD_NOT_FOUND);
      const after = await tx.customField.findFirstOrThrow({
        where: { id, agencyId: caller.agencyId },
        select: SELECT,
      });
      await this.logChange(
        tx,
        caller,
        after,
        'ARCHIVED',
        { ...after, archivedAt: null },
        { ...after, archivedAt },
      );
      return after;
    });
    return toField(row, true);
  }

  /**
   * Brings an archived field back, at the end of its record kind's order. The cap and the unique label are checked
   * again, because other fields were added while it was archived. 404 when gone or not archived.
   */
  async restore(caller: Caller, id: string): Promise<CustomFieldResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lockAgencyFields(tx, caller.agencyId);
        const current = await tx.customField.findFirst({
          where: {
            id,
            agencyId: caller.agencyId,
            archivedAt: { not: null },
          },
          select: { ...SELECT, archivedAt: true },
        });
        if (!current) throw new NotFoundException(FIELD_NOT_FOUND);
        await this.assertRoom(tx, caller.agencyId, current.entity);
        await this.assertLabelFree(
          tx,
          caller.agencyId,
          current.entity,
          current.label,
          id,
        );
        const restored = await tx.customField.update({
          where: { id },
          data: {
            archivedAt: null,
            sortOrder: await this.nextSortOrder(
              tx,
              caller.agencyId,
              current.entity,
            ),
          },
          select: SELECT,
        });
        await this.logChange(
          tx,
          caller,
          restored,
          'RESTORED',
          current,
          restored,
        );
        return restored;
      });
      return toField(row, true);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(FIELD_DUPLICATE);
      throw error;
    }
  }

  /**
   * Sets the order of one record kind's live fields: `ids` must name every live field of the kind exactly once
   * (400 otherwise, including an id of another kind or agency). Returns the list in the new order.
   */
  async reorder(
    caller: Caller,
    entity: CustomFieldEntity,
    ids: string[],
  ): Promise<CustomFieldPage> {
    const rows = await this.prisma.$transaction(async (tx) => {
      await this.lockAgencyFields(tx, caller.agencyId);
      const live = await tx.customField.findMany({
        where: { agencyId: caller.agencyId, entity, archivedAt: null },
        select: { id: true, entity: true, sortOrder: true },
      });
      const before = new Map(live.map((r) => [r.id, r]));
      const liveIds = new Set(live.map((r) => r.id));
      if (
        new Set(ids).size !== ids.length ||
        ids.length !== liveIds.size ||
        ids.some((id) => !liveIds.has(id))
      )
        throw new BadRequestException(REORDER_MISMATCH);
      for (const [index, id] of ids.entries()) {
        await tx.customField.updateMany({
          where: { id, agencyId: caller.agencyId, entity, archivedAt: null },
          data: { sortOrder: index },
        });
        const was = before.get(id);
        if (was && was.sortOrder !== index)
          await tx.customFieldChange.create({
            data: {
              agencyId: caller.agencyId,
              entity,
              fieldId: id,
              changedById: caller.id,
              action: 'REORDERED',
              fromDefinition: { sortOrder: was.sortOrder },
              toDefinition: { sortOrder: index },
            },
          });
      }
      return tx.customField.findMany({
        where: { agencyId: caller.agencyId, entity, archivedAt: null },
        select: SELECT,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      });
    });
    return {
      items: rows.map((row) => toField(row, true)),
      total: rows.length,
      page: 1,
      pageSize: Math.max(rows.length, 1),
    };
  }

  /**
   * One trail row for a definition change, in the caller's transaction (T-2420, D-22407). `who` is the session user and
   * the agency the caller's, never the request's. The snapshots hold the definition, never a record's value.
   */
  private async logChange(
    tx: Pick<Prisma.TransactionClient, 'customFieldChange'>,
    caller: Caller,
    field: Pick<FieldRow, 'id' | 'entity'>,
    action: ChangeAction,
    from: (FieldRow & { archivedAt?: Date | null }) | null,
    to: FieldRow & { archivedAt?: Date | null },
  ): Promise<void> {
    await tx.customFieldChange.create({
      data: {
        agencyId: caller.agencyId,
        entity: field.entity,
        fieldId: field.id,
        changedById: caller.id,
        action,
        fromDefinition: from ? definitionSnapshot(from) : undefined,
        toDefinition: definitionSnapshot(to),
      },
    });
  }

  /** A required field must reach everyone who fills the form, so it cannot also be hidden. */
  private assertVisibility(
    entity: CustomFieldEntity,
    hidden: readonly (CustomFieldHideableRole | Role)[] | undefined,
    required: boolean | undefined,
    requiredAtSubmission: boolean | undefined,
  ): void {
    if (requiredAtSubmission && entity !== 'CANDIDATE')
      throw new BadRequestException(SUBMISSION_ONLY_CANDIDATE);
    if ((required || requiredAtSubmission) && hidden && hidden.length > 0)
      throw new BadRequestException(REQUIRED_NOT_HIDDEN);
  }

  /** Applicants and vendors only fill in candidate fields (T-2511). */
  private assertAskable(
    entity: CustomFieldEntity,
    asked: boolean | undefined,
  ): void {
    if (asked && entity !== 'CANDIDATE')
      throw new BadRequestException(APPLICATION_ONLY_CANDIDATE);
  }

  private assertOptions(type: CustomFieldType, options: string[]): void {
    if (isChoiceFieldType(type)) {
      if (options.length === 0)
        throw new BadRequestException(CHOICE_NEEDS_OPTIONS);
      if (hasRepeat(options)) throw new BadRequestException(OPTION_TWICE);
    } else if (options.length > 0) {
      throw new BadRequestException(OPTIONS_ONLY_FOR_CHOICE);
    }
  }

  /** 422 when the record kind already has the most live fields. Counted in the caller's transaction. */
  private async assertRoom(
    db: Pick<Prisma.TransactionClient, 'customField'>,
    agencyId: string,
    entity: CustomFieldEntity,
  ): Promise<void> {
    const count = await db.customField.count({
      where: { agencyId, entity, archivedAt: null },
    });
    if (count >= CUSTOM_FIELDS_MAX_PER_ENTITY)
      throw new UnprocessableEntityException(capSentence());
  }

  /** One past the highest position of the record kind's fields (archived ones included), 0 for the first. */
  private async nextSortOrder(
    db: Pick<Prisma.TransactionClient, 'customField'>,
    agencyId: string,
    entity: CustomFieldEntity,
  ): Promise<number> {
    const { _max } = await db.customField.aggregate({
      where: { agencyId, entity },
      _max: { sortOrder: true },
    });
    return (_max.sortOrder ?? -1) + 1;
  }

  /** Per-agency transaction lock: serialises label, cap and order writes of one agency without blocking others. */
  private async lockAgencyFields(
    tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
    agencyId: string,
  ): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`custom_fields:${agencyId}`}))`;
  }

  /** The partial unique index is case-sensitive; this also refuses a name that differs only in case. */
  private async assertLabelFree(
    db: Pick<Prisma.TransactionClient, 'customField'>,
    agencyId: string,
    entity: CustomFieldEntity,
    label: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await db.customField.findFirst({
      where: {
        agencyId,
        entity,
        archivedAt: null,
        label: { equals: label, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException(FIELD_DUPLICATE);
  }
}
