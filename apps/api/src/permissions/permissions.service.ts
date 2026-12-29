import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PERMISSION_MODULE_KEYS,
  defaultPermission,
  isEnforcedPermission,
  isGrantablePermission,
  isOwner,
  isPermissionAction,
  isPermissionEffect,
  isPermissionModule,
  permissionActionsOf,
  resolvePermission,
  type PermissionAction,
  type PermissionEffect,
  type PermissionModule,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { pageArgs } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ListPermissionsQuery,
  MyPermissionsResponse,
  PermissionChangePage,
  PermissionOverridePage,
  SetPermissionDto,
  SetPermissionResponse,
} from './dto/permissions.dto.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;
type Subject = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const effectOf = (value: PermissionEffect | null | undefined) => value ?? null;

/**
 * Granular permissions (T-864, F-131, D-661). `can` is the one runtime check (`PermissionGuard` calls it); the rule is
 * `resolvePermission` in `@fa/shared`. Only the Owner writes overrides (`PermissionsController` is `@Roles('BOSS')`
 * except `mine`), and every write that changes something leaves a `permission_changes` row in the same transaction.
 * Nothing is cached, so a change applies on the person's next request. Overrides are per agency (T-1500, D-780): every read
 * and write is inside the caller's agency, so one agency's Owner never reads, sets or changes another's rules, and a new
 * agency starts with the role defaults alone.
 */
@Injectable()
export class PermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Whether `user` may perform `action` of `module` now: default roles, then role override, then personal override. */
  async can(
    user: Subject,
    module: PermissionModule,
    action: PermissionAction,
  ): Promise<boolean> {
    // No override can target the Owner, so the default answers (D-22135: a few asks upward are not the Owner's).
    if (isOwner(user.role)) return defaultPermission(user.role, module, action);
    const rows = await this.prisma.permissionOverride.findMany({
      where: {
        agencyId: user.agencyId,
        module,
        action,
        OR: [{ role: user.role }, { userId: user.id }],
      },
      select: { role: true, userId: true, effect: true },
    });
    return resolvePermission({
      role: user.role,
      module,
      action,
      roleEffect: rows.find((r) => r.role !== null)?.effect,
      userEffect: rows.find((r) => r.userId !== null)?.effect,
    });
  }

  /** The caller's effective permission for every enforced action, in one query. */
  async mine(user: Subject): Promise<MyPermissionsResponse> {
    const rows = isOwner(user.role)
      ? []
      : await this.prisma.permissionOverride.findMany({
          where: {
            agencyId: user.agencyId,
            OR: [{ role: user.role }, { userId: user.id }],
          },
          select: {
            role: true,
            userId: true,
            module: true,
            action: true,
            effect: true,
          },
        });
    const items = PERMISSION_MODULE_KEYS.flatMap((module) =>
      permissionActionsOf(module).map((action) => {
        const mine = rows.filter(
          (r) => r.module === module && r.action === action,
        );
        return {
          module,
          action,
          allowed: resolvePermission({
            role: user.role,
            module,
            action,
            roleEffect: mine.find((r) => r.role !== null)?.effect,
            userEffect: mine.find((r) => r.userId !== null)?.effect,
          }),
        };
      }),
    );
    return { items };
  }

  async list(
    caller: Caller,
    query: ListPermissionsQuery,
  ): Promise<PermissionOverridePage> {
    const where = this.filter(caller, query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.permissionOverride.findMany({
        where,
        orderBy: [
          { module: 'asc' },
          { action: 'asc' },
          { updatedAt: 'desc' },
          { id: 'asc' },
        ],
        select: {
          id: true,
          role: true,
          userId: true,
          module: true,
          action: true,
          effect: true,
          updatedAt: true,
          user: { select: { name: true } },
          updatedBy: { select: { name: true } },
        },
        ...pageArgs(query),
      }),
      this.prisma.permissionOverride.count({ where }),
    ]);
    return {
      items: rows.flatMap((r) =>
        isPermissionModule(r.module) && isPermissionAction(r.action)
          ? [
              {
                id: r.id,
                role: r.role,
                userId: r.userId,
                userName: r.user?.name ?? null,
                module: r.module,
                action: r.action,
                effect: r.effect,
                updatedAt: r.updatedAt.toISOString(),
                updatedByName: r.updatedBy.name,
              },
            ]
          : [],
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async changes(
    caller: Caller,
    query: ListPermissionsQuery,
  ): Promise<PermissionChangePage> {
    const where: Prisma.PermissionChangeWhereInput = {
      changedBy: inAgency(caller),
    };
    if (query.role) where.role = query.role;
    if (query.userId) where.userId = query.userId;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.permissionChange.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          role: true,
          userId: true,
          module: true,
          action: true,
          fromEffect: true,
          toEffect: true,
          createdAt: true,
          user: { select: { name: true } },
          changedBy: { select: { name: true } },
        },
        ...pageArgs(query),
      }),
      this.prisma.permissionChange.count({ where }),
    ]);
    return {
      items: rows.flatMap((r) =>
        isPermissionModule(r.module) && isPermissionAction(r.action)
          ? [
              {
                id: r.id,
                role: r.role,
                userId: r.userId,
                userName: r.user?.name ?? null,
                module: r.module,
                action: r.action,
                fromEffect: r.fromEffect,
                toEffect: r.toEffect,
                changedByName: r.changedBy.name,
                createdAt: r.createdAt.toISOString(),
              },
            ]
          : [],
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Sets, changes or (with `DEFAULT`) removes one override. Owner only; the Owner's own permissions cannot be touched. */
  async set(
    caller: Caller,
    body: SetPermissionDto,
  ): Promise<SetPermissionResponse> {
    const { module, action } = body;
    if (!isPermissionModule(module) || !isEnforcedPermission(module, action)) {
      throw new BadRequestException(
        'This action is not controlled for this module.',
      );
    }
    // Exactly one subject; null is as good as absent (the DTO refuses it, this keeps the service safe on its own).
    if ((body.role == null) === (body.userId == null)) {
      throw new BadRequestException('Choose either a role or one person.');
    }
    // An unknown effect is refused, never read as DEFAULT: that would silently delete the override (the DTO refuses it too).
    if (body.effect !== 'DEFAULT' && !isPermissionEffect(body.effect)) {
      throw new BadRequestException('Choose Allowed, Blocked or Default.');
    }
    const next: PermissionEffect | null =
      body.effect === 'DEFAULT' ? null : body.effect;
    // `can` answers the Owner first, so a role row for the Owner would look set and do nothing. DEFAULT stays open to clear one.
    if (next !== null && body.role != null && isOwner(body.role)) {
      throw new BadRequestException('The Owner always has every permission.');
    }

    const subjectRole: Role | null =
      body.userId != null ? null : (body.role ?? null);
    const subjectKey = body.userId ?? subjectRole;
    const where: Prisma.PermissionOverrideWhereInput = {
      agencyId: caller.agencyId,
      module,
      action,
      ...(body.userId != null
        ? { userId: body.userId }
        : { role: subjectRole }),
    };

    await this.prisma.$transaction(async (tx) => {
      // Row lock (Prisma can't express FOR UPDATE): the person's role is read here, so a role change cannot
      // land between this read and the write and leave an override chosen for the old role (T-864d).
      let targetRole: Role;
      // An archived person is as good as gone: 404, never an override for them.
      if (body.userId != null) {
        const [person] = await tx.$queryRaw<{ role: Role }[]>`
          SELECT "role" FROM "users"
          WHERE "id" = ${body.userId} AND "agencyId" = ${caller.agencyId}
            AND "archivedAt" IS NULL
          FOR UPDATE`;
        if (!person) throw new NotFoundException('This person was not found.');
        if (isOwner(person.role)) {
          throw new BadRequestException(
            'The Owner always has every permission.',
          );
        }
        targetRole = person.role;
      } else {
        // The exactly-one-subject check above guarantees a role here.
        targetRole = body.role as Role;
      }
      if (
        next === 'GRANT' &&
        !isGrantablePermission(targetRole, module, action)
      ) {
        throw new BadRequestException(
          'This role cannot be given this action: it cannot run what the action changes.',
        );
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`permission:${caller.agencyId}:${subjectKey}:${module}:${action}`}))`;
      const current = await tx.permissionOverride.findFirst({
        where,
        select: { id: true, effect: true },
      });
      const from = effectOf(current?.effect);
      if (from === next) return;
      if (next === null) {
        if (current)
          await tx.permissionOverride.delete({ where: { id: current.id } });
      } else if (current) {
        await tx.permissionOverride.update({
          where: { id: current.id },
          data: { effect: next, updatedById: caller.id },
        });
      } else {
        await tx.permissionOverride.create({
          data: {
            agencyId: caller.agencyId,
            role: subjectRole,
            userId: body.userId ?? null,
            module,
            action,
            effect: next,
            updatedById: caller.id,
          },
        });
      }
      await tx.permissionChange.create({
        data: {
          role: subjectRole,
          userId: body.userId ?? null,
          module,
          action,
          fromEffect: from,
          toEffect: next,
          changedById: caller.id,
        },
      });
    });
    return { effect: next ?? 'DEFAULT' };
  }

  private filter(
    caller: Caller,
    query: ListPermissionsQuery,
  ): Prisma.PermissionOverrideWhereInput {
    const where: Prisma.PermissionOverrideWhereInput = {
      agencyId: caller.agencyId,
    };
    if (query.role) where.role = query.role;
    if (query.userId) where.userId = query.userId;
    return where;
  }
}
