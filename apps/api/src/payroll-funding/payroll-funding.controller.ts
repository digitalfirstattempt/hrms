import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { ListPayrollFundingQuery } from './dto/list-payroll-funding.query.js';
import { PayrollFundingPage } from './dto/payroll-funding.response.js';
import { PayrollFundingService } from './payroll-funding.service.js';

/**
 * Payroll funding and advance tracker (T-903, F-170, D-375 to D-377). Owner, Manager (the clients they run)
 * and Accounts read, the roles of the cost sheet; TL and Recruiter get 403. Totals per client, never one
 * person's pay.
 */
@Controller('payroll-funding')
@Roles('BOSS', 'MANAGER', 'ACCOUNTS')
export class PayrollFundingController {
  constructor(private readonly funding: PayrollFundingService) {}

  @Get()
  @ApiOkResponse({ type: PayrollFundingPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPayrollFundingQuery,
  ): Promise<PayrollFundingPage> {
    return this.funding.list(user, query);
  }
}
