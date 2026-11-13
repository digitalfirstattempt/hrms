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
import { LOGIN_WINDOW_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateLoginWindowDto } from './dto/create-login-window.dto.js';
import { ListLoginWindowsQuery } from './dto/list-login-windows.query.js';
import {
  LoginWindowPage,
  LoginWindowResponse,
} from './dto/login-window.response.js';
import { LoginWindowsService } from './login-windows.service.js';

/**
 * Temporary sign-in windows outside a shift or on leave (T-1635, D-1642). Owner and Manager; a
 * Manager reaches the people in their chain (`userEditScope`).
 */
@Controller('login-windows')
@Roles(...LOGIN_WINDOW_ROLES)
export class LoginWindowsController {
  constructor(private readonly windows: LoginWindowsService) {}

  @Get()
  @ApiOkResponse({ type: LoginWindowPage })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListLoginWindowsQuery,
  ): Promise<LoginWindowPage> {
    return this.windows.list(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: LoginWindowResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or dates.' })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  @ApiNotFoundResponse({ description: 'The person was not found.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateLoginWindowDto,
  ): Promise<LoginWindowResponse> {
    return this.windows.create(user, body);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @ApiOkResponse({ type: LoginWindowResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  @ApiNotFoundResponse({ description: 'This sign-in window was not found.' })
  @ApiConflictResponse({ description: 'Already revoked.' })
  revoke(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LoginWindowResponse> {
    return this.windows.revoke(user, id);
  }
}
