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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CreateExpenseDto } from './dto/create-expense.dto.js';
import {
  ApproveExpenseDto,
  RejectExpenseDto,
} from './dto/decide-expense.dto.js';
import { ExpensePage, ExpenseResponse } from './dto/expense.response.js';
import { ListExpensesQuery } from './dto/list-expenses.query.js';
import { ExpensesService } from './expenses.service.js';

/**
 * Expenses with approval (T-503). Module `expenses` of the permission builder (T-2071, D-2330): by default
 * Owner, Manager and Accounts read and log (the `expenses` NavItem); only Owner and Manager approve or reject
 * (`approve`), limited by `canDecideExpense`.
 * Rows follow `expenseScope` (out of scope = 404).
 */
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  @RequirePermission('expenses', 'view')
  @ApiOkResponse({ type: ExpensePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListExpensesQuery,
  ): Promise<ExpensePage> {
    return this.expenses.list(user, query);
  }

  @Get(':id')
  @RequirePermission('expenses', 'view')
  @ApiOkResponse({ type: ExpenseResponse })
  @ApiNotFoundResponse({ description: 'This expense was not found.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ExpenseResponse> {
    return this.expenses.findOne(user, id);
  }

  @Post()
  @RequirePermission('expenses', 'create')
  @ApiCreatedResponse({ type: ExpenseResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateExpenseDto,
  ): Promise<ExpenseResponse> {
    return this.expenses.create(user, body);
  }

  @Post(':id/approve')
  @RequirePermission('expenses', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: ExpenseResponse })
  @ApiForbiddenResponse({ description: 'You may not decide this expense.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Already approved or rejected.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveExpenseDto,
  ): Promise<ExpenseResponse> {
    return this.expenses.decide(user, id, 'APPROVED', body.note ?? null);
  }

  @Post(':id/reject')
  @RequirePermission('expenses', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: ExpenseResponse })
  @ApiBadRequestResponse({ description: 'The reason is missing.' })
  @ApiForbiddenResponse({ description: 'You may not decide this expense.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Already approved or rejected.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectExpenseDto,
  ): Promise<ExpenseResponse> {
    return this.expenses.decide(user, id, 'REJECTED', body.note);
  }
}
