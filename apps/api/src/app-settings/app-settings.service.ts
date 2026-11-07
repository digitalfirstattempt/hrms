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
  canManageAppSettings,
  settingValueError,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AppSettingResponse } from './dto/app-setting.response.js';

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
   * Owner only. Checks `value` against the key's definition (400), then writes the setting and one
   * `app_setting_changes` row in one transaction. A write that leaves the value as it is writes
   * nothing. A per-key advisory lock keeps two writes at once in a clean from/to chain.
   */
  async set(
    caller: Caller,
    key: string,
    value: unknown,
  ): Promise<AppSettingResponse> {
    if (!canManageAppSettings(caller.role)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const def = this.definition(key);
    const message = settingValueError(def, value);
    if (message) throw new BadRequestException(message);
    const next = value as Json;

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`app_settings:${caller.agencyId}:${key}`}))`;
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
