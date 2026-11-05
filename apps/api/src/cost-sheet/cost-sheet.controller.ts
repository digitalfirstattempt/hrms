import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CostSheetService } from './cost-sheet.service.js';
import { CostSheetPage } from './dto/cost-sheet.response.js';
import { ListCostSheetQuery } from './dto/list-cost-sheet.query.js';

/**
 * Monthly payroll cost sheet (T-899, F-166, D-315 to D-317). Owner, Manager (the clients they run) and
 * Accounts read; TL and Recruiter get 403. Totals per client and site, never one person's pay.
 */
@Controller('payroll-cost-sheet')
@Roles('BOSS', 'MANAGER', 'ACCOUNTS')
export class CostSheetController {
  constructor(private readonly sheet: CostSheetService) {}

  @Get()
  @ApiOkResponse({ type: CostSheetPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListCostSheetQuery,
  ): Promise<CostSheetPage> {
    return this.sheet.list(user, query);
  }
}
