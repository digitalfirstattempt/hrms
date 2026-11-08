import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CANDIDATE_IMPORT_MAX_MB, STATEMENT_IMPORT_MAX_ROWS } from '@fa/shared';
import type { UploadedImport } from '../candidate-import/candidate-import.service.js';
import { StatementImportInterceptor } from '../candidate-import/import-upload.interceptor.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { PayrollCostReportQuery } from '../payroll/dto/payroll-cost-report.query.js';
import { BankFileQuery } from './dto/bank-file.query.js';
import { BankFilePreviewResponse } from './dto/bank-file.response.js';
import { StatementImportResponse } from './dto/statement-import.response.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { RevokePayslipApprovalDto } from './dto/revoke-payslip-approval.dto.js';
import { ApprovePayslipsDto } from './dto/approve-payslips.dto.js';
import { BatchDisbursementDto } from './dto/batch-disbursement.dto.js';
import { ExportReconciliationQuery } from './dto/export-reconciliation.query.js';
import { ListDisbursementsQuery } from './dto/list-disbursements.query.js';
import { ListReconciliationQuery } from './dto/list-reconciliation.query.js';
import {
  ApprovePayslipsResponse,
  RevokePayslipApprovalResponse,
  BatchDisbursementResponse,
  DisbursementPage,
  DisbursementResponse,
  ReconciliationPage,
} from './dto/payroll-disbursement.response.js';
import { RecordDisbursementDto } from './dto/record-disbursement.dto.js';
import { ReverseDisbursementDto } from './dto/reverse-disbursement.dto.js';
import { PayrollDisbursementsService } from './payroll-disbursements.service.js';

const STATEMENT_NOTE = `A UTF-8 CSV (preferred) or .xlsx bank statement, at most ${CANDIDATE_IMPORT_MAX_MB} MB and ${STATEMENT_IMPORT_MAX_ROWS} lines, with Reference, Date, Amount and Narration columns; the narration names the payslip (PAY-0001).`;
const STATEMENT_BODY = {
  type: 'object' as const,
  required: ['file'],
  properties: { file: { type: 'string' as const, format: 'binary' } },
};

/**
 * Salary disbursement reconciliation (T-902, F-169, D-339 to D-341). Net pay is salary, so only `DISBURSEMENT_ROLES`
 * (Owner, Accounts: the `payroll` NavItem's roles) read and write; rows follow `payslipScope`.
 */
@Controller('payroll-disbursements')
export class PayrollDisbursementsController {
  constructor(private readonly disbursements: PayrollDisbursementsService) {}

  @Get('reconciliation')
  @RequirePermission('payroll_disbursements', 'view')
  @ApiOkResponse({ type: ReconciliationPage })
  @ApiBadRequestResponse({ description: 'A bad month or filter.' })
  reconciliation(
    @CurrentUser() user: SessionUser,
    @Query() query: ListReconciliationQuery,
  ): Promise<ReconciliationPage> {
    return this.disbursements.reconciliation(user, query);
  }

  /** Declared before `:id/reverse` and next to the screen's read: it uses the same query (T-1024, D-417). */
  @Get('reconciliation/export')
  @RequirePermission('payroll_disbursements', 'export')
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description:
      "The month's reconciliation (net, paid, owed, exception per payslip, then totals) as a CSV, the same rows and totals as the screen.",
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description: 'A bad month or filter, or too many payslips.',
  })
  async reconciliationExport(
    @CurrentUser() user: SessionUser,
    @Query() query: ExportReconciliationQuery,
  ): Promise<StreamableFile> {
    const file = await this.disbursements.reconciliationExport(user, query);
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }

  @Get()
  @RequirePermission('payroll_disbursements', 'view')
  @ApiOkResponse({ type: DisbursementPage })
  @ApiNotFoundResponse({ description: 'This payslip was not found.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListDisbursementsQuery,
  ): Promise<DisbursementPage> {
    return this.disbursements.list(user, query);
  }

  /** Declared before `:id/reverse`; the file reveals account numbers, each logged as an identity reveal (D-393). */
  @Get('bank-file/preview')
  @RequirePermission('payroll_disbursements', 'view')
  @ApiOkResponse({ type: BankFilePreviewResponse })
  @ApiBadRequestResponse({ description: 'A bad month, or too many payslips.' })
  bankFilePreview(
    @CurrentUser() user: SessionUser,
    @Query() query: PayrollCostReportQuery,
  ): Promise<BankFilePreviewResponse> {
    return this.disbursements.bankFilePreview(user, query.month);
  }

  @Get('bank-file')
  @RequirePermission('payroll_disbursements', 'export')
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description:
      "The month's unpaid approved net pay as a bank bulk-transfer CSV.",
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({ description: 'A bad month, or too many payslips.' })
  @ApiConflictResponse({ description: 'Nothing to put in a file.' })
  async bankFile(
    @CurrentUser() user: SessionUser,
    @Query() query: BankFileQuery,
  ): Promise<StreamableFile> {
    const file = await this.disbursements.bankFile(
      user,
      query.month,
      query.layout,
    );
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }

  @Post('statement/preview')
  @RequirePermission('payroll_disbursements', 'view')
  @HttpCode(200)
  @UseInterceptors(StatementImportInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ description: STATEMENT_NOTE, schema: STATEMENT_BODY })
  @ApiOkResponse({
    type: StatementImportResponse,
    description: 'A dry run: every line judged, nothing written.',
  })
  @ApiBadRequestResponse({
    description: 'No file, an unreadable file or a missing column.',
  })
  statementPreview(
    @CurrentUser() user: SessionUser,
    @UploadedFile() file: UploadedImport | undefined,
  ): Promise<StatementImportResponse> {
    return this.disbursements.statementPreview(user, file);
  }

  @Post('statement')
  @RequirePermission('payroll_disbursements', 'create')
  @HttpCode(200)
  @UseInterceptors(StatementImportInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ description: STATEMENT_NOTE, schema: STATEMENT_BODY })
  @ApiOkResponse({
    type: StatementImportResponse,
    description: 'Matched lines are recorded as paid; the rest are listed.',
  })
  @ApiBadRequestResponse({
    description: 'No file, an unreadable file or a missing column.',
  })
  statementImport(
    @CurrentUser() user: SessionUser,
    @UploadedFile() file: UploadedImport | undefined,
  ): Promise<StatementImportResponse> {
    return this.disbursements.statementImport(user, file);
  }

  @Post('approve')
  @RequirePermission('payroll_disbursements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: ApprovePayslipsResponse })
  @ApiBadRequestResponse({ description: 'A bad month.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Body() body: ApprovePayslipsDto,
  ): Promise<ApprovePayslipsResponse> {
    return this.disbursements.approve(user, body);
  }

  @Post('revoke-approval')
  @RequirePermission('payroll_disbursements', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: RevokePayslipApprovalResponse })
  @ApiBadRequestResponse({ description: 'No payslips or no reason.' })
  @ApiConflictResponse({
    description: 'A payslip is not approved or already has a bank payment.',
  })
  revokeApproval(
    @CurrentUser() user: SessionUser,
    @Body() body: RevokePayslipApprovalDto,
  ): Promise<RevokePayslipApprovalResponse> {
    return this.disbursements.revoke(user, body);
  }

  @Post()
  @RequirePermission('payroll_disbursements', 'create')
  @ApiOkResponse({ type: DisbursementResponse })
  @ApiBadRequestResponse({
    description: 'A bad field, a future date, or no reason on a failure.',
  })
  @ApiNotFoundResponse({ description: 'This payslip was not found.' })
  @ApiConflictResponse({
    description:
      'The payslip is not approved, more than is owed, or the reference is already recorded.',
  })
  record(
    @CurrentUser() user: SessionUser,
    @Body() body: RecordDisbursementDto,
  ): Promise<DisbursementResponse> {
    return this.disbursements.record(user, body);
  }

  @Post('batch')
  @RequirePermission('payroll_disbursements', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: BatchDisbursementResponse })
  @ApiBadRequestResponse({ description: 'A bad field or a future date.' })
  @ApiNotFoundResponse({ description: 'A payslip was not found.' })
  @ApiConflictResponse({
    description: 'A payslip is not approved or is already paid in full.',
  })
  batch(
    @CurrentUser() user: SessionUser,
    @Body() body: BatchDisbursementDto,
  ): Promise<BatchDisbursementResponse> {
    return this.disbursements.batch(user, body);
  }

  @Post(':id/reverse')
  @RequirePermission('payroll_disbursements', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: DisbursementResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This payment was not found.' })
  @ApiConflictResponse({ description: 'Only a paid payment can be reversed.' })
  reverse(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReverseDisbursementDto,
  ): Promise<DisbursementResponse> {
    return this.disbursements.reverse(user, id, body);
  }
}
