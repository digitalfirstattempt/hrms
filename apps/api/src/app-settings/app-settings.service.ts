import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import {
  type AppSettingKey,
  type AppSettingValue,
  type SettingDefinition,
  MANAGER_APP_SETTING_KEYS,
  canChangeAppSetting,
  canManageAppSettings,
  settingValueError,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  AppSettingChangePage,
  AppSettingResponse,
} from './dto/app-setting.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Json = boolean | number | string;
export type AppSettingDefinitions = Readonly<Record<string, SettingDefinition>>;

/** Injection token for the registry (`APP_SETTINGS`), so a spec can give the service its own keys. */
export const APP_SETTING_DEFINITIONS = 'APP_SETTING_DEFINITIONS';

const SELECT = {
  key: true,
  value: true,
  updatedAt: true,
  updatedBy: { select: { id: true, name: true } },
} as const;

type Row = {
  value: unknown;
  updatedAt: Date;
  updatedBy: { id: string; name: string };
};

/**
 * Admin-configurable settings (T-740, D-072). `APP_SETTINGS` in `@fa/shared` lists the keys, their kind
 * and their default; `app_settings` holds only what the Owner changed. Other modules inject this
 * service and call `get`. Reads are never cached: one indexed lookup, so a change applies at once.
 */
@Injectable()
export class AppSettingsService {
  private readonly log = new Logger(AppSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_SETTING_DEFINITIONS)
    private readonly definitions: AppSettingDefinitions,
  ) {}

  /**
   * The agency's stored value, or the registry default when it never set one (or when the stored value no longer
   * fits its definition). Settings are per agency (T-1500, D-780): a new agency has no rows and so starts on the
   * registry defaults; nothing is copied from another agency.
   */
  async get<K extends AppSettingKey>(
    key: K,
    agencyId: string,
  ): Promise<AppSettingValue<K>> {
    const def = this.definition(key);
    const row = await this.prisma.appSetting.findUnique({
      where: { agencyId_key: { agencyId, key } },
      select: { value: true },
    });
    return this.effective(key, def, row?.value) as AppSettingValue<K>;
  }

  /** Every registered setting, in registry order. Bounded by the registry, so not paged. */
  async getAll(
    caller: Pick<Caller, 'agencyId'>,
  ): Promise<AppSettingResponse[]> {
    const keys = Object.keys(this.definitions);
    const rows = await this.prisma.appSetting.findMany({
      where: { agencyId: caller.agencyId, key: { in: keys } },
      select: SELECT,
    });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    return keys.map((key) =>
      this.toResponse(key, this.definitions[key], byKey.get(key) ?? null),
    );
  }

  /**
   * The Manager-editable settings (T-2309, D-22309): the line-up keys only, in registry order, for the
   * Interviews > Line-up panel. Bounded by `MANAGER_APP_SETTING_KEYS`, so not paged.
   */
  async getLineup(
    caller: Pick<Caller, 'agencyId'>,
  ): Promise<AppSettingResponse[]> {
    const keys = Object.keys(this.definitions).filter((k) =>
      MANAGER_APP_SETTING_KEYS.some((m) => m === k),
    );
    const rows = await this.prisma.appSetting.findMany({
      where: { agencyId: caller.agencyId, key: { in: keys } },
      select: SELECT,
    });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    return keys.map((key) =>
      this.toResponse(key, this.definitions[key], byKey.get(key) ?? null),
    );
  }

  /**
   * The Owner, or a Manager for the line-up keys (T-2309, `canChangeAppSetting`), otherwise 403 before the key
   * is even looked up. Checks `value` against the key's definition (400), then writes the setting and one
   * `app_setting_changes` row in one transaction. A write that leaves the value as it is writes
   * nothing. A per-key advisory lock keeps two writes at once in a clean from/to chain.
   */
  async set(
    caller: Caller,
    key: string,
    value: unknown,
  ): Promise<AppSettingResponse> {
    if (!canChangeAppSetting(caller.role, key)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const def = this.definition(key);
    const message = settingValueError(def, value);
    if (message) throw new BadRequestException(message);
    const next = value as Json;
    // The two invoice number prefixes must differ, so a placement and a staffing invoice never share a number (T-2336).
    const otherPrefix =
      key === 'invoices.numberPrefix'
        ? 'invoices.staffingNumberPrefix'
        : key === 'invoices.staffingNumberPrefix'
          ? 'invoices.numberPrefix'
          : null;
    const row = await this.prisma.$transaction(async (tx) => {
      // Lock this key and, for a prefix, the other prefix too (always in key order, so two writes cannot
      // deadlock), so the difference check below sees a settled other value.
      const lockKeys = (otherPrefix ? [key, otherPrefix] : [key]).sort();
      for (const lockKey of lockKeys) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`app_settings:${caller.agencyId}:${lockKey}`}))`;
      }
      if (otherPrefix) {
        const other = await tx.appSetting.findUnique({
          where: {
            agencyId_key: { agencyId: caller.agencyId, key: otherPrefix },
          },
          select: { value: true },
        });
        const otherDef = this.definition(otherPrefix);
        if (this.effective(otherPrefix, otherDef, other?.value) === next) {
          throw new BadRequestException(
            'The placement and staffing invoice prefixes must be different.',
          );
        }
      }
      const current = await tx.appSetting.findUnique({
        where: { agencyId_key: { agencyId: caller.agencyId, key } },
        select: SELECT,
      });
      const from = this.effective(key, def, current?.value);
      if (from === next) return current;
      const saved = await tx.appSetting.upsert({
        where: { agencyId_key: { agencyId: caller.agencyId, key } },
        create: {
          agencyId: caller.agencyId,
          key,
          value: next,
          updatedById: caller.id,
        },
        update: { value: next, updatedById: caller.id },
        select: SELECT,
      });
      await tx.appSettingChange.create({
        data: {
          settingKey: key,
          fromValue: from,
          toValue: next,
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
      });
      return saved;
    });
    return this.toResponse(key, def, row);
  }

  /**
   * One setting's changes in the caller's agency, newest first, with the value before and after each (T-2154,
   * NEW-013, D-22154c). Owner only, like the settings themselves.
   */
  async changes(
    caller: Caller,
    key: string,
    query: PaginationQuery,
  ): Promise<AppSettingChangePage> {
    if (!canManageAppSettings(caller.role)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    this.definition(key);
    const where = { agencyId: caller.agencyId, settingKey: key };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.appSettingChange.findMany({
        where,
        select: {
          id: true,
          fromValue: true,
          toValue: true,
          createdAt: true,
          changedBy: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.appSettingChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        fromValue: asJson(r.fromValue),
        toValue: asJson(r.toValue),
        changedBy: r.changedBy,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private definition(key: string): SettingDefinition {
    if (!Object.hasOwn(this.definitions, key)) {
      throw new NotFoundException('This setting does not exist.');
    }
    return this.definitions[key];
  }

  private effective(
    key: string,
    def: SettingDefinition,
    stored: unknown,
  ): Json {
    if (stored === undefined || stored === null) return def.default;
    if (settingValueError(def, stored)) {
      this.log.warn(
        `Stored value for setting ${key} no longer fits its definition; using the default.`,
      );
      return def.default;
    }
    return stored as Json;
  }

  private toResponse(
    key: string,
    def: SettingDefinition,
    row: Row | null,
  ): AppSettingResponse {
    const valid = row !== null && settingValueError(def, row.value) === null;
    return {
      key,
      value: valid ? (row.value as Json) : def.default,
      updatedAt: valid ? row.updatedAt.toISOString() : null,
      updatedBy: valid ? row.updatedBy : null,
    };
  }
}

/** A stored from or to value. `set` writes only booleans, numbers and strings; anything else is shown as its JSON text. */
function asJson(value: unknown): Json {
  return typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'string'
    ? value
    : JSON.stringify(value);
}
