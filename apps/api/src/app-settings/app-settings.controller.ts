import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { APP_SETTINGS_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { AppSettingsService } from './app-settings.service.js';
import {
  AppSettingChangePage,
  AppSettingResponse,
} from './dto/app-setting.response.js';
import { UpdateAppSettingDto } from './dto/update-app-setting.dto.js';

/**
 * Admin-configurable settings (T-740, D-072). Owner only, read and write, except the two line-up keys a
 * Manager may also read and change (T-2309, D-22309). One set per agency (T-1500, D-780):
 * the caller's own agency, never a request value.
 */
@Controller('settings/app')
@Roles(...APP_SETTINGS_ROLES)
export class AppSettingsController {
  constructor(private readonly settings: AppSettingsService) {}

  @Get()
  @ApiOkResponse({ type: AppSettingResponse, isArray: true })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the settings.' })
  getAll(@CurrentUser() user: SessionUser): Promise<AppSettingResponse[]> {
    return this.settings.getAll(user);
  }

  /** One setting's changes with the value before and after each (T-2154, NEW-013, D-22154c). */
  @Get(':key/changes')
  @ApiOkResponse({ type: AppSettingChangePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the settings.' })
  @ApiNotFoundResponse({ description: 'No setting has this key.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('key') key: string,
    @Query() query: PaginationQuery,
  ): Promise<AppSettingChangePage> {
    return this.settings.changes(user, key, query);
  }

  /** The two line-up settings a Manager may change (T-2309, D-22309). Declared before `:key` routes. */
  @Get('lineup')
  @Roles('BOSS', 'MANAGER')
  @ApiOkResponse({ type: AppSettingResponse, isArray: true })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Managers read the line-up settings.',
  })
  getLineup(@CurrentUser() user: SessionUser): Promise<AppSettingResponse[]> {
    return this.settings.getLineup(user);
  }

  /** The Owner changes any setting; a Manager only the line-up keys (the service decides per key). */
  @Put(':key')
  @Roles('BOSS', 'MANAGER')
  @ApiOkResponse({ type: AppSettingResponse })
  @ApiBadRequestResponse({
    description: 'The value does not fit this setting.',
  })
  @ApiForbiddenResponse({
    description:
      'Only the Owner changes the settings; a Manager only the line-up ones.',
  })
  @ApiNotFoundResponse({ description: 'No setting has this key.' })
  set(
    @CurrentUser() user: SessionUser,
    @Param('key') key: string,
    @Body() body: UpdateAppSettingDto,
  ): Promise<AppSettingResponse> {
    return this.settings.set(user, key, body.value);
  }
}
