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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CreateWriteOffDto } from './dto/create-write-off.dto.js';
import {
  ApproveWriteOffDto,
  RejectWriteOffDto,
} from './dto/decide-write-off.dto.js';
import { ListWriteOffsQuery } from './dto/list-write-offs.query.js';
import { WriteOffPage, WriteOffResponse } from './dto/write-offs.response.js';
import { WriteOffsService } from './write-offs.service.js';

/**
 * Write-off approval (T-862, F-129, D-204 to D-206). Reads: Owner, Manager (own clients), Accounts.
 * Asking and cancelling: Owner and Accounts. Deciding: Owner and the client's Manager, never on their own
 * request (the Owner excepted). An invoice outside the caller's scope is 404.
 */
@Controller('write-offs')
export class WriteOffsController {
  constructor(private readonly writeOffs: WriteOffsService) {}

  @Get()
  @RequirePermission('write_offs', 'view')
  @ApiOkResponse({ type: WriteOffPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListWriteOffsQuery,
  ): Promise<WriteOffPage> {
    return this.writeOffs.list(user, query);
  }

  @Post()
  @RequirePermission('write_offs', 'create')
  @ApiCreatedResponse({ type: WriteOffResponse })
  @ApiNotFoundResponse({ description: 'Invoice not found or not yours.' })
  @ApiConflictResponse({
    description: 'Void, paid, or it already has a write-off waiting.',
  })
  request(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateWriteOffDto,
  ): Promise<WriteOffResponse> {
    return this.writeOffs.request(user, body);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermission('write_offs', 'approve')
  @ApiOkResponse({ type: WriteOffResponse })
  @ApiNotFoundResponse({ description: 'Write-off not found or not yours.' })
  @ApiForbiddenResponse({ description: 'Your own request.' })
  @ApiConflictResponse({
    description: 'Already decided, or the invoice moved.',
  })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveWriteOffDto,
  ): Promise<WriteOffResponse> {
    return this.writeOffs.approve(user, id, body);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermission('write_offs', 'approve')
  @ApiOkResponse({ type: WriteOffResponse })
  @ApiNotFoundResponse({ description: 'Write-off not found or not yours.' })
  @ApiForbiddenResponse({ description: 'Your own request.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectWriteOffDto,
  ): Promise<WriteOffResponse> {
    return this.writeOffs.reject(user, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('write_offs', 'create')
  @ApiOkResponse({ type: WriteOffResponse })
  @ApiNotFoundResponse({ description: 'Write-off not found or not yours.' })
  @ApiForbiddenResponse({ description: 'Not the person who asked.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WriteOffResponse> {
    return this.writeOffs.cancel(user, id);
  }
}
