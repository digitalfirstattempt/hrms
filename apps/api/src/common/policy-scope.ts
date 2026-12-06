import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  EMPLOYEE_TYPES,
  POLICY_SCOPE_DEPARTMENT_MAX,
  POLICY_SCOPE_KINDS,
  departmentKey,
  type EmployeeType,
  type PolicyScopeKind,
  type PolicySubject,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { inAgency } from './agency.js';
import { squashOrNull } from './text.js';

/**
 * Who a scoped policy applies to (T-2149, D-2149), in a request body. Exactly the field of the kind is sent: `department` for
 * DEPARTMENT, `employeeType` for EMPLOYEE_TYPE (the employee group), `userId` for EMPLOYEE, none for AGENCY.
 */
export class PolicyScopeDto {
  @ApiPropertyOptional({
    enum: POLICY_SCOPE_KINDS,
    default: 'AGENCY',
    description:
      'Who the rules apply to: one employee, an employee group (employee type), a department, or the whole agency.',
  })
  @ValidateIf((_, v) => v !== undefined)
  @IsIn(POLICY_SCOPE_KINDS, { message: 'Choose who the rules apply to.' })
  scopeKind?: PolicyScopeKind;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: POLICY_SCOPE_DEPARTMENT_MAX,
    description: 'The department, as on the employee profile (any case).',
  })
  @IsOptional()
  @Transform(squashOrNull)
  @IsString({ message: 'Enter the department.' })
  @MaxLength(POLICY_SCOPE_DEPARTMENT_MAX, {
    message: `Keep the department under ${POLICY_SCOPE_DEPARTMENT_MAX} characters.`,
  })
  department?: string | null;

  @ApiPropertyOptional({ enum: EMPLOYEE_TYPES, nullable: true })
  @IsOptional()
  @IsIn(EMPLOYEE_TYPES, { message: 'Choose the employee group.' })
  employeeType?: EmployeeType | null;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('4', { message: 'Choose the employee.' })
  userId?: string | null;
}

/** The person a scope names, for display. */
export class PolicyScopePerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A scope as stored on a policy row. */
export interface StoredScope {
  scopeKind: PolicyScopeKind;
  scopeValue: string;
  scopeLabel: string | null;
  scopeUserId: string | null;
}

type Caller = Pick<SessionUser, 'agencyId'>;

/**
 * Turns a request's scope into the stored columns (400 when the fields do not fit the kind). An EMPLOYEE scope must name an
 * active person of the caller's agency (404 otherwise, so another agency's person does not leak).
 */
export async function storedScope(
  db: Pick<Prisma.TransactionClient, 'user'>,
  caller: Caller,
  dto: PolicyScopeDto,
): Promise<StoredScope> {
  const kind = dto.scopeKind ?? 'AGENCY';
  const department = dto.department ?? null;
  const employeeType = dto.employeeType ?? null;
  const userId = dto.userId ?? null;
  const extra = (allowed: 'department' | 'employeeType' | 'userId' | null) =>
    (allowed !== 'department' && department !== null) ||
    (allowed !== 'employeeType' && employeeType !== null) ||
    (allowed !== 'userId' && userId !== null);
  switch (kind) {
    case 'AGENCY':
      if (extra(null)) {
        throw new BadRequestException(
          'Rules for the whole agency name no department, group or employee.',
        );
      }
      return {
        scopeKind: kind,
        scopeValue: '',
        scopeLabel: null,
        scopeUserId: null,
      };
    case 'DEPARTMENT': {
      // A blank department would store a key no person has, so the rule could never apply.
      if (
        department === null ||
        departmentKey(department) === '' ||
        extra('department')
      ) {
        throw new BadRequestException('Enter the department only.');
      }
      return {
        scopeKind: kind,
        scopeValue: departmentKey(department),
        scopeLabel: department,
        scopeUserId: null,
      };
    }
    case 'EMPLOYEE_TYPE':
      if (!employeeType || extra('employeeType')) {
        throw new BadRequestException('Choose the employee group only.');
      }
      return {
        scopeKind: kind,
        scopeValue: employeeType,
        scopeLabel: null,
        scopeUserId: null,
      };
    case 'EMPLOYEE': {
      if (!userId || extra('userId')) {
        throw new BadRequestException('Choose the employee only.');
      }
      const person = await db.user.findFirst({
        where: { id: userId, ...inAgency(caller), archivedAt: null },
        select: { id: true },
      });
      if (!person) throw new NotFoundException('This person was not found.');
      return {
        scopeKind: kind,
        scopeValue: person.id,
        scopeLabel: null,
        scopeUserId: person.id,
      };
    }
    default: {
      // Fail closed: a kind this switch does not know must never be stored as a scope.
      const unknownKind: never = kind;
      void unknownKind;
      throw new BadRequestException('Choose who the rules apply to.');
    }
  }
}

/** The fields a person's scoped policy is resolved from. */
export const POLICY_SUBJECT_SELECT = {
  id: true,
  department: true,
  employeeType: true,
} satisfies Prisma.UserSelect;

/** The scope filter for the rows that may reach any of `subjects`: their ids, groups and departments, and the agency. */
export function scopesWhere(subjects: readonly PolicySubject[]): Array<{
  scopeKind: PolicyScopeKind;
  scopeValue?: { in: string[] };
}> {
  const departments = [
    ...new Set(
      subjects
        .map((s) => (s.department ? departmentKey(s.department) : ''))
        .filter((d) => d !== ''),
    ),
  ];
  return [
    { scopeKind: 'AGENCY' },
    { scopeKind: 'EMPLOYEE', scopeValue: { in: subjects.map((s) => s.id) } },
    {
      scopeKind: 'EMPLOYEE_TYPE',
      scopeValue: { in: [...new Set(subjects.map((s) => s.employeeType))] },
    },
    { scopeKind: 'DEPARTMENT', scopeValue: { in: departments } },
  ];
}
