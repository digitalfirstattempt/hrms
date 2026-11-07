import { Body, Controller, Get, Put } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  AccessSettingsResponse,
  UpdateAccessSettingsDto,
} from './dto/platform-access-settings.dto.js';
import { PlatformAccessSettingsService } from './platform-access-settings.service.js';

/** The grace and read-only lengths, edited by the platform (T-1591, D-823). Owner first, then `isPlatformOperator`. */
@Controller('platform/access-settings')
@Roles('BOSS')
export class PlatformAccessSettingsController {
  constructor(private readonly settings: PlatformAccessSettingsService) {}

  @Get()
  @ApiOkResponse({ type: AccessSettingsResponse })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  read(@CurrentUser() user: SessionUser): Promise<AccessSettingsResponse> {
    return this.settings.read(user);
  }

  @Put()
  @ApiOkResponse({ type: AccessSettingsResponse })
  @ApiBadRequestResponse({ description: 'A length is out of range.' })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  update(
    @CurrentUser() user: SessionUser,
    @Body() body: UpdateAccessSettingsDto,
  ): Promise<AccessSettingsResponse> {
    return this.settings.update(user, body);
  }
}
