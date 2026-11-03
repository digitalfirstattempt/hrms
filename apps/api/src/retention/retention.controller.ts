import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { RETENTION_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { UpdateRetentionPolicyDto } from './dto/update-retention-policy.dto.js';
import {
  RetentionPolicyResponse,
  RetentionPurgedResponse,
  RetentionRunPage,
} from './dto/retention.response.js';
import { RetentionService } from './retention.service.js';

/** Data retention (T-869, D-207, D-208). Owner only, read and write: one set of policies for the whole agency. */
@Controller('retention')
@Roles(...RETENTION_ROLES)
export class RetentionController {
  constructor(private readonly retention: RetentionService) {}

  @Get('policies')
  @ApiOkResponse({ type: RetentionPolicyResponse, isArray: true })
  @ApiForbiddenResponse({
    description: 'Only the Owner reads the retention policies.',
  })
  policies(): Promise<RetentionPolicyResponse[]> {
    return this.retention.list();
  }

  @Put('policies/:dataClass')
  @ApiOkResponse({ type: RetentionPolicyResponse })
  @ApiBadRequestResponse({
    description:
      'The number of days is outside what this kind of data accepts.',
  })
  @ApiForbiddenResponse({
    description: 'Only the Owner changes the retention policies.',
  })
  @ApiNotFoundResponse({ description: 'There is no such kind of data.' })
  setPolicy(
    @CurrentUser() user: SessionUser,
    @Param('dataClass') dataClass: string,
    @Body() body: UpdateRetentionPolicyDto,
  ): Promise<RetentionPolicyResponse> {
    return this.retention.setPolicy(user, dataClass, body.days);
  }

  @Get('runs')
  @ApiOkResponse({ type: RetentionRunPage })
  @ApiForbiddenResponse({
    description: 'Only the Owner reads the purge history.',
  })
  runs(@Query() query: PaginationQuery): Promise<RetentionRunPage> {
    return this.retention.runs(query);
  }

  /** Deletes everything past its keep time now, instead of waiting for the hourly job. Each class writes a run row. */
  @Post('purge')
  @HttpCode(200)
  @ApiOkResponse({ type: RetentionPurgedResponse, isArray: true })
  @ApiForbiddenResponse({ description: 'Only the Owner deletes expired data.' })
  purge(@CurrentUser() user: SessionUser): Promise<RetentionPurgedResponse[]> {
    return this.retention.purge('MANUAL', user);
  }
}
