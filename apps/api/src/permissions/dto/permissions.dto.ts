import {
  PERMISSION_ACTIONS,
  PERMISSION_EFFECTS,
  PERMISSION_MODULE_KEYS,
  PERMISSION_TARGET_ROLES,
  ROLES,
  type Page,
  type PermissionAction,
  type PermissionEffect,
  type PermissionModule,
  type Role,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID, ValidateIf } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `PUT /permissions`: set one override, or send `DEFAULT` to remove it. Exactly one of `role` and `userId`. */
export class SetPermissionDto {
  @ApiPropertyOptional({ enum: PERMISSION_TARGET_ROLES })
  // Absent is allowed, an explicit null is not: it would pass for "no role" and match the wrong rows.
  @ValidateIf((o: SetPermissionDto) => o.role !== undefined)
  @IsIn(PERMISSION_TARGET_ROLES, {
    message: 'Choose a role other than the Owner.',
  })
  role?: Role;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((o: SetPermissionDto) => o.userId !== undefined)
  @IsUUID(undefined, { message: 'Choose a person.' })
  userId?: string;

  @ApiProperty({ enum: PERMISSION_MODULE_KEYS })
  @IsIn(PERMISSION_MODULE_KEYS, { message: 'Choose a module.' })
  module: PermissionModule;

  @ApiProperty({ enum: PERMISSION_ACTIONS })
  @IsIn(PERMISSION_ACTIONS, { message: 'Choose an action.' })
  action: PermissionAction;

  @ApiProperty({
    enum: [...PERMISSION_EFFECTS, 'DEFAULT'],
    description: 'GRANT, DENY, or DEFAULT to remove the override.',
  })
  @IsIn([...PERMISSION_EFFECTS, 'DEFAULT'], {
    message: 'Choose Allowed, Blocked or Default.',
  })
  effect: PermissionEffect | 'DEFAULT';
}

/** Filters of `GET /permissions` and `GET /permissions/changes`. */
export class ListPermissionsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: ROLES })
  @IsOptional()
  @IsIn(ROLES, { message: 'Choose a role.' })
  role?: Role;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Choose a person.' })
  userId?: string;
}

export class PermissionOverrideResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ROLES, nullable: true, type: String })
  role: Role | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  userId: string | null;

  @ApiProperty({ type: String, nullable: true })
  userName: string | null;

  @ApiProperty({ enum: PERMISSION_MODULE_KEYS })
  module: PermissionModule;

  @ApiProperty({ enum: PERMISSION_ACTIONS })
  action: PermissionAction;

  @ApiProperty({ enum: PERMISSION_EFFECTS })
  effect: PermissionEffect;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;

  @ApiProperty()
  updatedByName: string;
}

export class PermissionOverridePage implements Page<PermissionOverrideResponse> {
  @ApiProperty({ type: [PermissionOverrideResponse] })
  items: PermissionOverrideResponse[];
  @ApiProperty()
  total: number;
  @ApiProperty()
  page: number;
  @ApiProperty()
  pageSize: number;
}

export class PermissionChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ROLES, nullable: true, type: String })
  role: Role | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  userId: string | null;

  @ApiProperty({ type: String, nullable: true })
  userName: string | null;

  @ApiProperty({ enum: PERMISSION_MODULE_KEYS })
  module: PermissionModule;

  @ApiProperty({ enum: PERMISSION_ACTIONS })
  action: PermissionAction;

  @ApiProperty({
    enum: PERMISSION_EFFECTS,
    nullable: true,
    type: String,
    description: 'Before; null = the default.',
  })
  fromEffect: PermissionEffect | null;

  @ApiProperty({
    enum: PERMISSION_EFFECTS,
    nullable: true,
    type: String,
    description: 'After; null = back to the default.',
  })
  toEffect: PermissionEffect | null;

  @ApiProperty()
  changedByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class PermissionChangePage implements Page<PermissionChangeResponse> {
  @ApiProperty({ type: [PermissionChangeResponse] })
  items: PermissionChangeResponse[];
  @ApiProperty()
  total: number;
  @ApiProperty()
  page: number;
  @ApiProperty()
  pageSize: number;
}

export class MyPermission {
  @ApiProperty({ enum: PERMISSION_MODULE_KEYS })
  module: PermissionModule;

  @ApiProperty({ enum: PERMISSION_ACTIONS })
  action: PermissionAction;

  @ApiProperty()
  allowed: boolean;
}

export class SetPermissionResponse {
  @ApiProperty({ enum: [...PERMISSION_EFFECTS, 'DEFAULT'] })
  effect: PermissionEffect | 'DEFAULT';
}

/** The caller's effective permission for every enforced module action. */
export class MyPermissionsResponse {
  @ApiProperty({ type: [MyPermission] })
  items: MyPermission[];
}
