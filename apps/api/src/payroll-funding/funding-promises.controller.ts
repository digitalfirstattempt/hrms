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
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { FUNDING_PROMISE_WRITE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateFundingPromiseDto } from './dto/create-funding-promise.dto.js';
import {
  FundingPromisePage,
  FundingPromiseResponse,
} from './dto/funding-promise.response.js';
import { ListFundingPromisesQuery } from './dto/list-funding-promises.query.js';
import { FundingPromisesService } from './funding-promises.service.js';

/**
 * Funding promises (T-1162, D-1114): what a client has said it will pay for a month, and by when. Same readers as
 * the funding report (Owner, Manager, Accounts); the same three write, a Manager only for their own clients.
 */
@Controller('payroll-funding/promises')
@Roles('BOSS', 'MANAGER', 'ACCOUNTS')
export class FundingPromisesController {
  constructor(private readonly promises: FundingPromisesService) {}

  @Get()
  @ApiOkResponse({ type: FundingPromisePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListFundingPromisesQuery,
  ): Promise<FundingPromisePage> {
    return this.promises.list(user, query);
  }

  @Post()
  @Roles(...FUNDING_PROMISE_WRITE_ROLES)
  @ApiCreatedResponse({ type: FundingPromiseResponse })
  @ApiNotFoundResponse({ description: 'The client was not found.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() dto: CreateFundingPromiseDto,
  ): Promise<FundingPromiseResponse> {
    return this.promises.create(user, dto);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles(...FUNDING_PROMISE_WRITE_ROLES)
  @ApiOkResponse({ type: FundingPromiseResponse })
  @ApiNotFoundResponse({ description: 'The promise was not found.' })
  @ApiConflictResponse({ description: 'Already cancelled.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<FundingPromiseResponse> {
    return this.promises.cancel(user, id);
  }
}
