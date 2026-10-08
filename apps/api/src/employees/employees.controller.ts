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
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateEmployeeDto } from './dto/create-employee.dto.js';
import {
  EmployeePage,
  EmployeeResponse,
  OrgNode,
} from './dto/employee.response.js';
import { ListEmployeesQuery } from './dto/list-employees.query.js';
import { UpdateEmployeeDto } from './dto/update-employee.dto.js';
import { EmployeesService } from './employees.service.js';

/**
 * Staff directory, org tree and edits (T-401). Reads have no `@Roles`: every signed-in user may
 * read the directory and the tree. Writes are Owner and Manager only, limited to
 * `userEditScope` in the service (out of scope = 404).
 */
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @ApiOkResponse({ type: EmployeePage })
  list(@Query() query: ListEmployeesQuery): Promise<EmployeePage> {
    return this.employees.list(query);
  }

  @Get('org-tree')
  @ApiOkResponse({ type: [OrgNode] })
  orgTree(): Promise<OrgNode[]> {
    return this.employees.orgTree();
  }

  @Get(':id')
  @ApiOkResponse({ type: EmployeeResponse })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<EmployeeResponse> {
    return this.employees.findOne(id);
  }

  @Post()
  @Roles('BOSS', 'MANAGER')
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
  @Roles('BOSS', 'MANAGER')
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

  @Post(':id/archive')
  @Roles('BOSS', 'MANAGER')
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
