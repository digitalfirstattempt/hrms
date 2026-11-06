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
import { ExportPayrollProfitabilityQuery } from './dto/export-payroll-profitability.query.js';
import { ListPayrollProfitabilityQuery } from './dto/list-payroll-profitability.query.js';
import { PayrollProfitabilityPage } from './dto/payroll-profitability.response.js';
import { PayrollProfitabilityService } from './payroll-profitability.service.js';

/**
 * Client-wise payroll profitability (T-905, F-172, D-345 to D-347). Owner, Manager (the clients they run)
 * and Accounts read, the roles of the cost sheet; TL and Recruiter get 403. Totals per client, never one
 * person's pay. `export` downloads the same report (T-1034).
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

  /** Next to the screen's read and built from it: the same rows and totals, as CSV or Excel (T-1034, D-490). */
  @Get('export')
  @ApiProduces(
    'text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  )
  @ApiOkResponse({
    description:
      "The month's profitability (a row per client, then the totals) as a CSV or Excel attachment, the same rows and totals as the screen.",
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description: 'A bad month, client or format, or too many clients.',
  })
  async export(
    @CurrentUser() user: SessionUser,
    @Query() query: ExportPayrollProfitabilityQuery,
  ): Promise<StreamableFile> {
    const file = await this.report.export(user, query);
    return new StreamableFile(file.bytes, {
      type: file.type,
      length: file.bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
