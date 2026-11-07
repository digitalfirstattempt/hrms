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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { AGENCY_REGISTRATION_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { AgencyRegistrationsService } from './agency-registrations.service.js';
import {
  ListAgencyRegistrationsQuery,
  RejectAgencyRegistrationDto,
} from './dto/agency-registration.dto.js';
import {
  AgencyRegistrationPage,
  AgencyRegistrationResponse,
} from './dto/agency-registration.response.js';

const NOT_PLATFORM = 'Only the Owner of the platform agency reviews requests.';

/**
 * The platform Owner's review of agency registrations (T-821, F-088, D-670). `@Roles` lets the
 * Owner role in; the service then refuses an Owner of any other agency (403).
 */
@Controller('agency-registrations')
@Roles(...AGENCY_REGISTRATION_ROLES)
export class AgencyRegistrationsController {
  constructor(private readonly registrations: AgencyRegistrationsService) {}

  @Get()
  @ApiOkResponse({ type: AgencyRegistrationPage })
  @ApiForbiddenResponse({ description: NOT_PLATFORM })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAgencyRegistrationsQuery,
  ): Promise<AgencyRegistrationPage> {
    return this.registrations.list(user, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: AgencyRegistrationResponse })
  @ApiForbiddenResponse({ description: NOT_PLATFORM })
  @ApiNotFoundResponse({ description: 'Request not found.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AgencyRegistrationResponse> {
    return this.registrations.findOne(user, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOkResponse({ type: AgencyRegistrationResponse })
  @ApiForbiddenResponse({ description: NOT_PLATFORM })
  @ApiNotFoundResponse({ description: 'Request not found.' })
  @ApiConflictResponse({
    description:
      'Already decided, email not confirmed, or the email is in use.',
  })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AgencyRegistrationResponse> {
    return this.registrations.approve(user, id);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOkResponse({ type: AgencyRegistrationResponse })
  @ApiForbiddenResponse({ description: NOT_PLATFORM })
  @ApiNotFoundResponse({ description: 'Request not found.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectAgencyRegistrationDto,
  ): Promise<AgencyRegistrationResponse> {
    return this.registrations.reject(user, id, body);
  }
}
