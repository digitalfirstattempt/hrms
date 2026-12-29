import { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { ListPayslipsQuery } from './dto/list-payslips.query.js';
import {
  PayrollCostReportResponse,
  PayrollRunResponse,
  PayslipPage,
  PayslipResponse,
  PayslipVoidResponse,
} from './dto/payslip.response.js';
import {
  PayrollCostReportQuery,
  StatutoryExportQuery,
} from './dto/payroll-cost-report.query.js';
import { RunPayrollDto } from './dto/run-payroll.dto.js';
import { VoidPayslipDto } from './dto/void-payslip.dto.js';
import { PayrollService } from './payroll.service.js';
import { payslipFileName, payslipPdf } from './payslip-pdf.js';

/**
 * Payroll and payslips (T-504, D-027; void T-507, D-030). Payslips show salaries, so only
 * `SALARY_ROLES` (Owner, Accounts; the `payroll` NavItem) may call these routes, and rows follow `payslipScope`.
 */
@Controller('payslips')
export class PayrollController {
  constructor(
    private readonly payroll: PayrollService,
    private readonly branding: AgencyBrandingService,
  ) {}

  @Get()
  @RequirePermission('payroll', 'view')
  @ApiOkResponse({ type: PayslipPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPayslipsQuery,
  ): Promise<PayslipPage> {
    return this.payroll.list(user, query);
  }

  @Get('cost-report')
  @RequirePermission('payroll', 'view')
  @ApiOkResponse({ type: PayrollCostReportResponse })
  @ApiBadRequestResponse({ description: 'A bad month.' })
  costReport(
    @CurrentUser() user: SessionUser,
    @Query() query: PayrollCostReportQuery,
  ): Promise<PayrollCostReportResponse> {
    return this.payroll.costReport(user, query.month);
  }

  /** The month's employer PF and ESIC per person as a CSV attachment (T-1102, D-381). Declared before `:id`. */
  @Get('cost-report/statutory-export')
  @RequirePermission('payroll', 'export')
  @ApiProduces('text/csv', 'text/plain')
  @ApiOkResponse({
    description:
      'Employer PF and ESIC per person for the month as a CSV, or with `layout` the EPFO ECR text file or the ESIC contribution sheet (T-1340).',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description:
      'A bad month, too many payslips to export, or a person the chosen portal layout cannot take (no UAN, no ESIC number, no employee PF deduction).',
  })
  async statutoryExport(
    @CurrentUser() user: SessionUser,
    @Query() query: StatutoryExportQuery,
  ): Promise<StreamableFile> {
    const file = await this.payroll.statutoryReturn(
      user,
      query.month,
      query.layout,
    );
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: file.contentType,
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }

  @Post('run')
  @RequirePermission('payroll', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: PayrollRunResponse })
  @ApiBadRequestResponse({
    description:
      'A bad month or week, both or neither given, a week that does not start on a Monday, or a period that has not started.',
  })
  run(
    @CurrentUser() user: SessionUser,
    @Body() body: RunPayrollDto,
  ): Promise<PayrollRunResponse> {
    if ((body.month === undefined) === (body.week === undefined)) {
      throw new BadRequestException('Choose a month or a week to run.');
    }
    return body.week !== undefined
      ? this.payroll.runWeekly(user, body.week)
      : this.payroll.run(user, body.month!);
  }

  @Post(':id/void')
  @RequirePermission('payroll', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: PayslipVoidResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This payslip was not found.' })
  @ApiConflictResponse({ description: 'This payslip is already void.' })
  void(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VoidPayslipDto,
  ): Promise<PayslipVoidResponse> {
    return this.payroll.void(user, id, body.reason);
  }

  @Get(':id')
  @RequirePermission('payroll', 'view')
  @ApiOkResponse({ type: PayslipResponse })
  @ApiNotFoundResponse({ description: 'This payslip was not found.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PayslipResponse> {
    return this.payroll.findOne(user, id);
  }

  @Get(':id/pdf')
  @RequirePermission('payroll', 'view')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'The payslip as a PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'This payslip was not found.' })
  async pdf(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const payslip = await this.payroll.findOne(user, id);
    const bytes = payslipPdf(
      payslip,
      await this.branding.agencyName(user),
      await this.branding.invoiceBranding(user),
    );
    return new StreamableFile(bytes, {
      type: 'application/pdf',
      length: bytes.length,
      disposition: attachmentDisposition(payslipFileName(payslip)),
    });
  }
}
