import { DATA_LOG_READ_ROLES, DATA_LOG_WRITE_ROLES } from '@fa/shared';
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
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { DataLogService } from './data-log.service.js';
import { CreateDataLogEntryDto } from './dto/create-data-log-entry.dto.js';
import {
  DataLogEntryPage,
  DataLogEntryResponse,
} from './dto/data-log-entry.response.js';
import { ListDataLogQuery } from './dto/list-data-log.query.js';
import { UpdateDataLogEntryDto } from './dto/update-data-log-entry.dto.js';

/**
 * The Team Lead data log (T-795, D-129, F-038). Reads are open to the roles of the `leads`
 * `NavItem` (Owner, Manager, TL) through `dataLogScope`; only a TL writes, on their own rows.
 * Out of scope = 404; a Recruiter or Accounts gets 403.
 */
@Controller('data-log')
@Roles(...DATA_LOG_READ_ROLES)
export class DataLogController {
  constructor(private readonly dataLog: DataLogService) {}

  @Get()
  @ApiOkResponse({ type: DataLogEntryPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListDataLogQuery,
  ): Promise<DataLogEntryPage> {
    return this.dataLog.list(user, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: DataLogEntryResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DataLogEntryResponse> {
    return this.dataLog.findOne(user, id);
  }

  @Post()
  @Roles(...DATA_LOG_WRITE_ROLES)
  @ApiCreatedResponse({ type: DataLogEntryResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiConflictResponse({
    description: 'Your data log already has this phone number.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateDataLogEntryDto,
  ): Promise<DataLogEntryResponse> {
    return this.dataLog.create(user, body);
  }

  @Patch(':id')
  @Roles(...DATA_LOG_WRITE_ROLES)
  @ApiOkResponse({ type: DataLogEntryResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({ description: 'Not found, archived or not yours.' })
  @ApiConflictResponse({
    description: 'Your data log already has this phone number.',
  })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateDataLogEntryDto,
  ): Promise<DataLogEntryResponse> {
    return this.dataLog.update(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @Roles(...DATA_LOG_WRITE_ROLES)
  @ApiOkResponse({ type: DataLogEntryResponse })
  @ApiNotFoundResponse({ description: 'Not found, archived or not yours.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DataLogEntryResponse> {
    return this.dataLog.archive(user, id);
  }
}
