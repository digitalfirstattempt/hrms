import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { DISBURSEMENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { ApprovePayslipsDto } from './dto/approve-payslips.dto.js';
import { BatchDisbursementDto } from './dto/batch-disbursement.dto.js';
import { ListDisbursementsQuery } from './dto/list-disbursements.query.js';
import { ListReconciliationQuery } from './dto/list-reconciliation.query.js';
import {
  ApprovePayslipsResponse,
  BatchDisbursementResponse,
  DisbursementPage,
  DisbursementResponse,
  ReconciliationPage,
} from './dto/payroll-disbursement.response.js';
import { RecordDisbursementDto } from './dto/record-disbursement.dto.js';
import { ReverseDisbursementDto } from './dto/reverse-disbursement.dto.js';
import { PayrollDisbursementsService } from './payroll-disbursements.service.js';

/**
 * Salary disbursement reconciliation (T-902, F-169, D-339 to D-341). Net pay is salary, so only `DISBURSEMENT_ROLES`
 * (Owner, Accounts: the `payroll` NavItem's roles) read and write; rows follow `payslipScope`.
 */
@Controller('payroll-disbursements')
@Roles(...DISBURSEMENT_ROLES)
export class PayrollDisbursementsController {
  constructor(private readonly disbursements: PayrollDisbursementsService) {}

  @Get('reconciliation')
  @ApiOkResponse({ type: ReconciliationPage })
  @ApiBadRequestResponse({ description: 'A bad month or filter.' })
  reconciliation(
    @CurrentUser() user: SessionUser,
    @Query() query: ListReconciliationQuery,
  ): Promise<ReconciliationPage> {
    return this.disbursements.reconciliation(user, query);
  }

  @Get()
  @ApiOkResponse({ type: DisbursementPage })
  @ApiNotFoundResponse({ description: 'This payslip was not found.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListDisbursementsQuery,
  ): Promise<DisbursementPage> {
    return this.disbursements.list(user, query);
  }

  @Post('approve')
  @HttpCode(200)
  @ApiOkResponse({ type: ApprovePayslipsResponse })
  @ApiBadRequestResponse({ description: 'A bad month.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Body() body: ApprovePayslipsDto,
  ): Promise<ApprovePayslipsResponse> {
    return this.disbursements.approve(user, body);
  }

  @Post()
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
