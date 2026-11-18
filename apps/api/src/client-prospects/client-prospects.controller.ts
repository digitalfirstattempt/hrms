import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { ClientInquiriesService } from './client-inquiries.service.js';
import { ClientProspectsService } from './client-prospects.service.js';
import {
  ClientInquiryPage,
  ClientInquiryResponse,
} from './dto/client-inquiry.response.js';
import {
  ClientProspectPage,
  ClientProspectResponse,
} from './dto/client-prospect.response.js';
import { CreateClientInquiryDto } from './dto/create-client-inquiry.dto.js';
import { CreateClientProspectDto } from './dto/create-client-prospect.dto.js';
import {
  InquiryClientParam,
  InquiryClientRoutePage,
  InquiryRoutesResponse,
  InquirySourceParam,
  SetInquiryRouteDto,
} from './dto/inquiry-route.dto.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ListClientProspectsQuery } from './dto/list-client-prospects.query.js';
import { MoveClientProspectDto } from './dto/move-client-prospect.dto.js';
import { UpdateClientProspectDto } from './dto/update-client-prospect.dto.js';

/**
 * Client prospects (T-1641, D-1641, FLOW-008): Owner and Manager, through `clientProspectScope`
 * (the Owner all, a Manager theirs and their people's; out of scope = 404). Anyone else reads, edits and
 * moves only the prospects they own, from a routed inquiry (T-1693, D-2250). Turning a won prospect into
 * a client also needs the `clients` `create` permission.
 */
@Controller('client-prospects')
@Roles('BOSS', 'MANAGER')
export class ClientProspectsController {
  constructor(private readonly prospects: ClientProspectsService) {}

  @Get()
  @Roles(...ROLES)
  @ApiOkResponse({ type: ClientProspectPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListClientProspectsQuery,
  ): Promise<ClientProspectPage> {
    return this.prospects.list(user, query);
  }

  @Get(':id')
  @Roles(...ROLES)
  @ApiOkResponse({ type: ClientProspectResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientProspectResponse> {
    return this.prospects.findOne(user, id);
  }

  @Post()
  @ApiCreatedResponse({ type: ClientProspectResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateClientProspectDto,
  ): Promise<ClientProspectResponse> {
    return this.prospects.create(user, body);
  }

  @Patch(':id')
  @Roles(...ROLES)
  @ApiOkResponse({ type: ClientProspectResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({
    description: 'Not found, archived or outside your scope.',
  })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateClientProspectDto,
  ): Promise<ClientProspectResponse> {
    return this.prospects.update(user, id, body);
  }

  @Post(':id/stage')
  @Roles(...ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: ClientProspectResponse })
  @ApiBadRequestResponse({
    description: 'Same stage, or Lost without a reason.',
  })
  @ApiNotFoundResponse({
    description: 'Not found, archived or outside your scope.',
  })
  @ApiConflictResponse({ description: 'Already a client, or moved meanwhile.' })
  move(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MoveClientProspectDto,
  ): Promise<ClientProspectResponse> {
    return this.prospects.move(user, id, body);
  }

  @Post(':id/convert')
  @HttpCode(200)
  @RequirePermission('clients', 'create')
  @ApiOkResponse({ type: ClientProspectResponse })
  @ApiBadRequestResponse({ description: 'The prospect is not Won.' })
  @ApiNotFoundResponse({
    description: 'Not found, archived or outside your scope.',
  })
  @ApiConflictResponse({ description: 'Already a client.' })
  convert(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientProspectResponse> {
    return this.prospects.convert(user, id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: ClientProspectResponse })
  @ApiNotFoundResponse({
    description: 'Not found, archived or outside your scope.',
  })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClientProspectResponse> {
    return this.prospects.archive(user, id);
  }
}

/**
 * Client inquiries (T-1641, D-1641, FLOW-009): the Owner sees all, a Manager the ones routed to them or their
 * people, anyone else the ones routed to them (T-1693, D-2250). Logging one is for the Owner and Managers.
 */
@Controller('client-inquiries')
@Roles('BOSS', 'MANAGER')
export class ClientInquiriesController {
  constructor(private readonly inquiries: ClientInquiriesService) {}

  @Get()
  @Roles(...ROLES)
  @ApiOkResponse({ type: ClientInquiryPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListClientProspectsQuery,
  ): Promise<ClientInquiryPage> {
    return this.inquiries.list(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: ClientInquiryResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateClientInquiryDto,
  ): Promise<ClientInquiryResponse> {
    return this.inquiries.create(user, body);
  }
}

/** Who inquiries from each source go to (T-1641, D-1641, FLOW-010). Owner and Manager read and set it. */
@Controller('client-inquiry-routes')
@Roles('BOSS', 'MANAGER')
export class ClientInquiryRoutesController {
  constructor(private readonly inquiries: ClientInquiriesService) {}

  @Get()
  @ApiOkResponse({ type: InquiryRoutesResponse })
  routes(@CurrentUser() user: SessionUser): Promise<InquiryRoutesResponse> {
    return this.inquiries.routes(user);
  }

  @Get('clients')
  @ApiOkResponse({ type: InquiryClientRoutePage })
  clientRoutes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<InquiryClientRoutePage> {
    return this.inquiries.clientRoutes(user, query);
  }

  /** Who handles inquiries about one client (T-1693, D-2250). A client outside the caller's scope is 404. */
  @Put('clients/:clientId')
  @ApiOkResponse({ type: InquiryClientRoutePage })
  @ApiBadRequestResponse({
    description: 'The person is not an active employee.',
  })
  @ApiNotFoundResponse({ description: 'The client is not one of yours.' })
  setClientRoute(
    @CurrentUser() user: SessionUser,
    @Param() params: InquiryClientParam,
    @Body() body: SetInquiryRouteDto,
  ): Promise<InquiryClientRoutePage> {
    return this.inquiries.setClientRoute(
      user,
      params.clientId,
      body.assigneeId,
    );
  }

  @Put(':source')
  @ApiOkResponse({ type: InquiryRoutesResponse })
  @ApiBadRequestResponse({
    description: 'The person is not an active employee.',
  })
  setRoute(
    @CurrentUser() user: SessionUser,
    @Param() params: InquirySourceParam,
    @Body() body: SetInquiryRouteDto,
  ): Promise<InquiryRoutesResponse> {
    return this.inquiries.setRoute(user, params.source, body.assigneeId);
  }
}
