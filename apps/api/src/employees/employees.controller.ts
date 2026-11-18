import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { RECORD_SCOPE_WRITE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CreateEmployeeDto } from './dto/create-employee.dto.js';
import { EmployeeChangePage } from './dto/employee-change.response.js';
import {
  EmployeePage,
  EmployeeResponse,
  OrgNode,
} from './dto/employee.response.js';
import { ListEmployeesQuery } from './dto/list-employees.query.js';
import { SalaryRuleResponse } from './dto/salary-rule.response.js';
import { SetRecordAccessDto } from './dto/set-record-access.dto.js';
import { SetSalaryDto } from './dto/set-salary.dto.js';
import { UpdateEmployeeDto } from './dto/update-employee.dto.js';
import { EmployeesService } from './employees.service.js';

/**
 * Staff directory, org tree and edits (T-401). Reads have no permission: every signed-in user may
 * read the directory and the tree. Writes are module `employees` of the permission builder (T-2125, D-2340),
 * by default Owner and Manager, limited to `userEditScope` in the service (out of scope = 404); the change log
 * is `employee_history` view (same roles). Salary (T-406, D-014) is `employee_salary` edit (Owner and Accounts):
 * `salaryPaise` is in responses for those roles only. Record access stays `@Roles` (Owner only).
 */
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @ApiOkResponse({ type: EmployeePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListEmployeesQuery,
  ): Promise<EmployeePage> {
    return this.employees.list(user, query);
  }

  @Get('org-tree')
  @ApiOkResponse({ type: [OrgNode] })
  orgTree(@CurrentUser() user: SessionUser): Promise<OrgNode[]> {
    return this.employees.orgTree(user);
  }

  /** What the web app needs to hide "Set salary" the rule forbids (T-111, D-073); the API still enforces it. */
  @Get('salary-rule')
  @RequirePermission('employee_salary', 'edit')
  @ApiOkResponse({ type: SalaryRuleResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner and Accounts.' })
  salaryRule(@CurrentUser() user: SessionUser): Promise<SalaryRuleResponse> {
    return this.employees.salaryRule(user);
  }

  @Get(':id')
  @ApiOkResponse({ type: EmployeeResponse })
  @ApiNotFoundResponse({
    description:
      'Not found, or archived and not yours to read (the Owner and the Manager of their chain may).',
  })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<EmployeeResponse> {
    return this.employees.findOne(user, id);
  }

  /**
   * Who changed this person's role, reporting line or archive, and when (T-450, D-069). The Owner,
   * and a Manager for their own chain (`userEditScope`); archived people too.
   */
  @Get(':id/changes')
  @RequirePermission('employee_history', 'view')
  @ApiOkResponse({ type: EmployeeChangePage })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your team.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<EmployeeChangePage> {
    return this.employees.changes(user, id, query);
  }

  @Post()
  @RequirePermission('employees', 'create')
  @ApiCreatedResponse({ type: EmployeeResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or reporting line.' })
  @ApiForbiddenResponse({ description: 'The role may not be given out.' })
  @ApiConflictResponse({ description: 'The email is already used.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateEmployeeDto,
  ): Promise<EmployeeResponse> {
    return this.employees.create(user, body);
  }

  @Patch(':id')
  @RequirePermission('employees', 'edit')
  @ApiOkResponse({ type: EmployeeResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or reporting line.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your team.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateEmployeeDto,
  ): Promise<EmployeeResponse> {
    return this.employees.update(user, id, body);
  }

  /** Owner and Accounts only (T-406, D-014). Any active person; never your own unless Owner. */
  @Patch(':id/salary')
  @RequirePermission('employee_salary', 'edit')
  @ApiOkResponse({ type: EmployeeResponse })
  @ApiBadRequestResponse({ description: 'Invalid amount, or your own salary.' })
  @ApiForbiddenResponse({ description: 'Only the Owner and Accounts.' })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  setSalary(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetSalaryDto,
  ): Promise<EmployeeResponse> {
    return this.employees.setSalary(user, id, body);
  }

  /**
   * Owner only (T-865, F-132, D-591): how far a TL or Recruiter sees other people's candidates and
   * submissions, and their branch. Logged in `record_scope_changes`.
   */
  @Patch(':id/record-access')
  @Roles(...RECORD_SCOPE_WRITE_ROLES)
  @ApiOkResponse({ type: EmployeeResponse })
  @ApiBadRequestResponse({
    description:
      'Not a Team Lead or Recruiter, or branch access without a branch.',
  })
  @ApiForbiddenResponse({ description: 'Only the Owner.' })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  setRecordAccess(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetRecordAccessDto,
  ): Promise<EmployeeResponse> {
    return this.employees.setRecordAccess(user, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('employees', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: EmployeeResponse })
  @ApiBadRequestResponse({ description: 'Self, or still has reports.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your team.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<EmployeeResponse> {
    return this.employees.archive(user, id);
  }
}
