import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import {
  COMPANY_SETTINGS_READ_ROLES,
  COMPANY_SETTINGS_WRITE_ROLES,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CompanySettingsService } from './company-settings.service.js';
import {
  CompanySettingsChangePage,
  CompanySettingsResponse,
} from './dto/company-settings.response.js';
import { UpdateCompanySettingsDto } from './dto/update-company-settings.dto.js';

/**
 * First Attempt's own GSTIN, state and invoice statutory values (T-501, T-518, D-038, D-098). The Owner and Accounts read them, only the
 * Owner sets them. One row per agency (T-1500, D-780): the caller's own.
 */
@Controller('company-settings')
export class CompanySettingsController {
  constructor(private readonly settings: CompanySettingsService) {}

  @Get()
  @Roles(...COMPANY_SETTINGS_READ_ROLES)
  @ApiOkResponse({ type: CompanySettingsResponse })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Accounts read them.',
  })
  get(@CurrentUser() user: SessionUser): Promise<CompanySettingsResponse> {
    return this.settings.get(user);
  }

  /** The changes, newest first, with the values before and after; the bank account number masked (T-2210, D-22210). */
  @Get('changes')
  @Roles(...COMPANY_SETTINGS_READ_ROLES)
  @ApiOkResponse({ type: CompanySettingsChangePage })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Accounts read them.',
  })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<CompanySettingsChangePage> {
    return this.settings.changes(user, query);
  }

  @Put()
  @Roles(...COMPANY_SETTINGS_WRITE_ROLES)
  @ApiOkResponse({ type: CompanySettingsResponse })
  @ApiBadRequestResponse({ description: 'Invalid GSTIN or state.' })
  @ApiForbiddenResponse({ description: 'Only the Owner sets them.' })
  update(
    @CurrentUser() user: SessionUser,
    @Body() body: UpdateCompanySettingsDto,
  ): Promise<CompanySettingsResponse> {
    return this.settings.update(user, body);
  }
}
