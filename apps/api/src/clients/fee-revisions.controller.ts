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
import { CreateFeeRevisionDto } from './dto/create-fee-revision.dto.js';
import {
  ApproveFeeRevisionDto,
  RejectFeeRevisionDto,
} from './dto/decide-fee-revision.dto.js';
import {
  FeeInForceQuery,
  ListFeeRevisionsQuery,
} from './dto/fee-revision.query.js';
import {
  FeeInForceResponse,
  FeeRevisionPage,
  FeeRevisionResponse,
} from './dto/fee-revision.response.js';
import { FeeRevisionsService } from './fee-revisions.service.js';

/**
 * Dated fee revisions of one client (T-895, F-162, D-336 to D-338). Reads: Owner, Manager and
 * Accounts under `clientScope`, never a TL (T-1805, D-2170). Asking, cancelling and deciding: Owner and the
 * client's Manager, never deciding their own request (the Owner excepted). Out of scope = 404.
 */
@Controller('clients/:clientId/fee-revisions')
export class FeeRevisionsController {
  constructor(private readonly revisions: FeeRevisionsService) {}

  /** Every revision of the client, newest effective date first, with each approved one's end date. */
  @Get()
  @RequirePermission('client_fee_revisions', 'view')
  @ApiOkResponse({ type: FeeRevisionPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ListFeeRevisionsQuery,
  ): Promise<FeeRevisionPage> {
    return this.revisions.list(user, clientId, query);
  }

  /** The fee terms in force on one day: what a past month was priced at. */
  @Get('in-force')
  @RequirePermission('client_fee_revisions', 'view')
  @ApiOkResponse({ type: FeeInForceResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  inForce(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: FeeInForceQuery,
  ): Promise<FeeInForceResponse> {
    return this.revisions.inForceFor(user, clientId, query.on);
  }

  @Post()
  @RequirePermission('client_fee_revisions', 'create')
  @ApiCreatedResponse({ type: FeeRevisionResponse })
  @ApiBadRequestResponse({
    description:
      'The terms do not add up, the day is past, or nothing changes.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  @ApiConflictResponse({ description: 'One revision is already waiting.' })
  request(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: CreateFeeRevisionDto,
  ): Promise<FeeRevisionResponse> {
    return this.revisions.request(user, clientId, body);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermission('client_fee_revisions', 'approve')
  @ApiOkResponse({ type: FeeRevisionResponse })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  @ApiForbiddenResponse({ description: 'Your own request.' })
  @ApiConflictResponse({ description: 'Already decided, or the day passed.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveFeeRevisionDto,
  ): Promise<FeeRevisionResponse> {
    return this.revisions.approve(user, clientId, id, body);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermission('client_fee_revisions', 'approve')
  @ApiOkResponse({ type: FeeRevisionResponse })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  @ApiForbiddenResponse({ description: 'Your own request.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectFeeRevisionDto,
  ): Promise<FeeRevisionResponse> {
    return this.revisions.reject(user, clientId, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('client_fee_revisions', 'create')
  @ApiOkResponse({ type: FeeRevisionResponse })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  @ApiForbiddenResponse({ description: 'Only the requester can cancel.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<FeeRevisionResponse> {
    return this.revisions.cancel(user, clientId, id);
  }
}
