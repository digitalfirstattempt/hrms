import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { PAYROLL_CYCLE_POLICY_WRITE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CreatePayrollCyclePolicyDto } from './dto/create-payroll-cycle-policy.dto.js';
import { PayrollCycleMonthQuery } from './dto/payroll-cycle-month.query.js';
import {
  PayrollCycleForMonthResponse,
  PayrollCyclePolicyPage,
  PayrollCyclePolicyResponse,
} from './dto/payroll-cycle-policy.response.js';
import { PayrollCyclePolicyService } from './payroll-cycle-policy.service.js';

/** Dated, versioned payroll cycle rules (T-1636, D-1161). The Owner adds versions; Accounts reads. */
@Controller('payroll-cycle-policies')
export class PayrollCyclePolicyController {
  constructor(private readonly policies: PayrollCyclePolicyService) {}

  @Get()
  @RequirePermission('payroll_settings', 'view')
  @ApiOkResponse({ type: PayrollCyclePolicyPage })
  @ApiForbiddenResponse({ description: 'Only the Owner and Accounts read.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PayrollCyclePolicyPage> {
    return this.policies.list(user, query);
  }

  @Get('for-month')
  @RequirePermission('payroll_settings', 'view')
  @ApiOkResponse({ type: PayrollCycleForMonthResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner and Accounts read.' })
  @ApiNotFoundResponse({ description: 'No such active person.' })
  forMonth(
    @CurrentUser() user: SessionUser,
    @Query() query: PayrollCycleMonthQuery,
  ): Promise<PayrollCycleForMonthResponse> {
    return this.policies.forMonth(user, query.month, query.userId);
  }

  @Post()
  @Roles(...PAYROLL_CYCLE_POLICY_WRITE_ROLES)
  @ApiCreatedResponse({ type: PayrollCyclePolicyResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or a past date.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds a version.' })
  @ApiNotFoundResponse({ description: 'No such active person.' })
  @ApiConflictResponse({ description: 'A version already starts that day.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreatePayrollCyclePolicyDto,
  ): Promise<PayrollCyclePolicyResponse> {
    return this.policies.create(user, body);
  }
}
