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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CreateTaskDto } from './dto/create-task.dto.js';
import { ListTasksQuery } from './dto/list-tasks.query.js';
import { AssigneePage, TaskPage, TaskResponse } from './dto/task.response.js';
import { UpdateTaskDto } from './dto/update-task.dto.js';
import { TasksService } from './tasks.service.js';

/**
 * Tasks, personal to-dos and follow-ups (T-403). Module `tasks` of the permission builder (T-2071, D-2330), by
 * default the `tasks` NavItem roles (Accounts has no Tasks). Rows are limited by `taskScope`; who may change what is decided in the service.
 */
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @RequirePermission('tasks', 'view')
  @ApiOkResponse({ type: TaskPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListTasksQuery,
  ): Promise<TaskPage> {
    return this.tasks.list(user, query);
  }

  /** People the caller may give a task to or invite to a meeting. */
  @Get('assignees')
  @RequirePermission('tasks', 'view')
  @ApiOkResponse({ type: AssigneePage })
  assignees(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<AssigneePage> {
    return this.tasks.assignees(user, query);
  }

  @Post()
  @RequirePermission('tasks', 'create')
  @ApiCreatedResponse({ type: TaskResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, or the assignee is outside your team.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateTaskDto,
  ): Promise<TaskResponse> {
    return this.tasks.create(user, body);
  }

  @Patch(':id')
  @RequirePermission('tasks', 'edit')
  @ApiOkResponse({ type: TaskResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, or the assignee is outside your team.',
  })
  @ApiForbiddenResponse({
    description: 'Only the creator edits; the assignee changes the status.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateTaskDto,
  ): Promise<TaskResponse> {
    return this.tasks.update(user, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('tasks', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: TaskResponse })
  @ApiForbiddenResponse({ description: 'Only the creator removes a task.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TaskResponse> {
    return this.tasks.archive(user, id);
  }
}
