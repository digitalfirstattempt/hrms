import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CANDIDATE_FIELD_HIDEABLE_ROLES,
  CANDIDATE_FIELDS_MAX,
  type CandidateFieldHideableRole,
  type CandidateFieldType,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CandidateFieldPage,
  CandidateFieldResponse,
} from './dto/candidate-field.response.js';
import type { CreateCandidateFieldDto } from './dto/create-candidate-field.dto.js';
import type { UpdateCandidateFieldDto } from './dto/update-candidate-field.dto.js';

const SELECT = {
  id: true,
  label: true,
  type: true,
  options: true,
  hint: true,
  hiddenFromRoles: true,
  requiredAtSubmission: true,
} satisfies Prisma.CandidateFieldSelect;

type FieldRow = Prisma.CandidateFieldGetPayload<{ select: typeof SELECT }>;

/** The row as the API returns it; `hiddenFromRoles` is shown to the Owner only. */
function toField(row: FieldRow, showHidden: boolean): CandidateFieldResponse {
  return {
    ...row,
    hiddenFromRoles: showHidden
      ? CANDIDATE_FIELD_HIDEABLE_ROLES.filter((r) =>
          row.hiddenFromRoles.includes(r),
        )
      : [],
  };
}

export const REQUIRED_NOT_HIDDEN =
  'A field that is required at submission cannot be hidden from anyone.';

/** The fields of the caller's agency that `role` may not see (T-990, D-945). The Owner is never hidden from anything. */
export async function hiddenFieldIds(
  db: Pick<Prisma.TransactionClient, 'candidateField'>,
  agencyId: string,
  role: Role | undefined,
): Promise<Set<string>> {
  if (!role || role === 'BOSS') return new Set();
  const rows = await db.candidateField.findMany({
    where: { agencyId, hiddenFromRoles: { has: role } },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

export const FIELD_NOT_FOUND = 'This field was not found.';
const FIELD_NULL = 'A field name or choice list cannot be empty.';
export const FIELD_DUPLICATE = 'A field with this name already exists.';
const SELECT_NEEDS_OPTIONS = 'Give a choice field at least one option.';
const OPTIONS_ONLY_FOR_SELECT = 'Only a choice field has options.';
const OPTION_TWICE = 'Each option can be listed once.';

type Caller = Pick<SessionUser, 'id' | 'agencyId' | 'role'>;

/** True when two options differ only in case or are equal. */
function hasRepeat(options: string[]): boolean {
  return new Set(options.map((o) => o.toLowerCase())).size !== options.length;
}

/**
 * The agency's custom candidate fields (T-845, F-112, D-322). Everyone who works on candidates reads the list (the
 * controller's roles); the Owner adds, edits and archives. One list per agency (T-1500, D-780): the caller's own. The type
 * never changes; archiving hides the field from forms and keeps every stored value.
 */
@Injectable()
export class CandidateFieldsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Live fields, oldest first (the order the Owner added them, so the form keeps a stable layout). */
  async list(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<CandidateFieldPage> {
    const where = {
      agencyId: caller.agencyId,
      archivedAt: null,
      // A field hidden from the caller's role is not listed at all (T-990, D-945).
      ...(caller.role === 'BOSS'
        ? {}
        : { NOT: { hiddenFromRoles: { has: caller.role } } }),
    } satisfies Prisma.CandidateFieldWhereInput;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.candidateField.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.candidateField.count({ where }),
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
    dto: CreateCandidateFieldDto,
  ): Promise<CandidateFieldResponse> {
    const options = dto.options ?? [];
    this.assertOptions(dto.type, options);
    this.assertVisibility(dto.hiddenFromRoles, dto.requiredAtSubmission);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // Lock the table's live rows' count against a parallel add: the count and the insert are one unit.
        await tx.$executeRaw`LOCK TABLE "candidate_fields" IN SHARE ROW EXCLUSIVE MODE`;
        const count = await tx.candidateField.count({
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
        if (count >= CANDIDATE_FIELDS_MAX) {
          throw new UnprocessableEntityException(
            `You can have at most ${CANDIDATE_FIELDS_MAX} custom fields. Archive one you no longer use first.`,
          );
        }
        await this.assertLabelFree(tx, caller.agencyId, dto.label);
        return tx.candidateField.create({
          data: {
            agencyId: caller.agencyId,
            label: dto.label,
            type: dto.type,
            options,
            hint: dto.hint ?? null,
            hiddenFromRoles: dto.hiddenFromRoles ?? [],
            requiredAtSubmission: dto.requiredAtSubmission ?? false,
          },
          select: SELECT,
        });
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
    dto: UpdateCandidateFieldDto,
  ): Promise<CandidateFieldResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const current = await tx.candidateField.findFirst({
          where: { id, agencyId: caller.agencyId, archivedAt: null },
          select: {
            type: true,
            hiddenFromRoles: true,
            requiredAtSubmission: true,
          },
        });
        if (!current) throw new NotFoundException(FIELD_NOT_FOUND);
        if (dto.label === null || dto.options === null)
          throw new BadRequestException(FIELD_NULL);
        if (dto.options !== undefined)
          this.assertOptions(current.type, dto.options);
        this.assertVisibility(
          dto.hiddenFromRoles ?? current.hiddenFromRoles,
          dto.requiredAtSubmission ?? current.requiredAtSubmission,
        );
        if (dto.label !== undefined)
          await this.assertLabelFree(tx, caller.agencyId, dto.label, id);
        return tx.candidateField.update({
          where: { id },
          data: {
            label: dto.label,
            options: dto.options,
            hint: dto.hint,
            hiddenFromRoles: dto.hiddenFromRoles,
            requiredAtSubmission: dto.requiredAtSubmission,
          },
          select: SELECT,
        });
      });
      return toField(row, true);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(FIELD_DUPLICATE);
      throw error;
    }
  }

  /** Archives a field: it leaves the forms, candidates keep the value. 404 when gone or already archived. */
  async archive(caller: Caller, id: string): Promise<CandidateFieldResponse> {
    const { count } = await this.prisma.candidateField.updateMany({
      where: { id, agencyId: caller.agencyId, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(FIELD_NOT_FOUND);
    const row = await this.prisma.candidateField.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
    return toField(row, true);
  }

  /** A required field must reach everyone who submits, so it cannot also be hidden. */
  private assertVisibility(
    hidden: readonly (CandidateFieldHideableRole | Role)[] | undefined,
    required: boolean | undefined,
  ): void {
    if (required && hidden && hidden.length > 0)
      throw new BadRequestException(REQUIRED_NOT_HIDDEN);
  }

  private assertOptions(type: CandidateFieldType, options: string[]): void {
    if (type === 'SELECT') {
      if (options.length === 0)
        throw new BadRequestException(SELECT_NEEDS_OPTIONS);
      if (hasRepeat(options)) throw new BadRequestException(OPTION_TWICE);
    } else if (options.length > 0) {
      throw new BadRequestException(OPTIONS_ONLY_FOR_SELECT);
    }
  }

  /** The partial unique index is case-sensitive; this also refuses a name that differs only in case. */
  private async assertLabelFree(
    db: Pick<Prisma.TransactionClient, 'candidateField'>,
    agencyId: string,
    label: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await db.candidateField.findFirst({
      where: {
        agencyId,
        archivedAt: null,
        label: { equals: label, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException(FIELD_DUPLICATE);
  }
}
