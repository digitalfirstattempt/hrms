import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { ListPayrollProfitabilityQuery } from './dto/list-payroll-profitability.query.js';
import { PayrollProfitabilityPage } from './dto/payroll-profitability.response.js';
import { PayrollProfitabilityService } from './payroll-profitability.service.js';

/**
 * Client-wise payroll profitability (T-905, F-172, D-345 to D-347). Owner, Manager (the clients they run)
 * and Accounts read, the roles of the cost sheet; TL and Recruiter get 403. Totals per client, never one
 * person's pay.
 */
@Controller('payroll-profitability')
@Roles('BOSS', 'MANAGER', 'ACCOUNTS')
export class PayrollProfitabilityController {
  constructor(private readonly report: PayrollProfitabilityService) {}

  @Get()
  @ApiOkResponse({ type: PayrollProfitabilityPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPayrollProfitabilityQuery,
  ): Promise<PayrollProfitabilityPage> {
    return this.report.list(user, query);
  }
}
