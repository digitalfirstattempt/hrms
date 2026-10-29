import { Body, Controller, Get, Put } from '@nestjs/common';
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
import { CompanySettingsService } from './company-settings.service.js';
import { CompanySettingsResponse } from './dto/company-settings.response.js';
import { UpdateCompanySettingsDto } from './dto/update-company-settings.dto.js';

/**
 * First Attempt's own GSTIN, state and invoice statutory values (T-501, T-518, D-038, D-098). The Owner and Accounts read them, only the
 * Owner sets them. Not row-scoped: there is one row for the whole agency.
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
  get(): Promise<CompanySettingsResponse> {
    return this.settings.get();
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
