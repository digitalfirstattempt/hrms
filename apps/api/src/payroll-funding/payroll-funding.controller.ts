import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { ExportPayrollFundingQuery } from './dto/export-payroll-funding.query.js';
import { ListPayrollFundingQuery } from './dto/list-payroll-funding.query.js';
import { PayrollFundingPage } from './dto/payroll-funding.response.js';
import { PayrollFundingService } from './payroll-funding.service.js';

/**
 * Payroll funding and advance tracker (T-903, F-170, D-375 to D-377). Owner, Manager (the clients they run)
 * and Accounts read, the roles of the cost sheet; TL and Recruiter get 403. Totals per client, never one
 * person's pay. `export` downloads the same report as CSV (T-1160).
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

  /** Next to the screen's read and built from it: the same rows and totals, as CSV (T-1160, D-540). */
  @Get('export')
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description:
      "The month's funding (a row per client, then the totals) as a CSV attachment, the same rows and totals as the screen.",
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description: 'A bad month or client, or too many clients.',
  })
  async export(
    @CurrentUser() user: SessionUser,
    @Query() query: ExportPayrollFundingQuery,
  ): Promise<StreamableFile> {
    const file = await this.funding.export(user, query);
    return new StreamableFile(file.bytes, {
      type: file.type,
      length: file.bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
