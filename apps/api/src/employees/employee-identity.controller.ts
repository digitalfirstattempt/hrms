import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import {
  EmployeeIdentityResponse,
  RevealedIdentityResponse,
} from './dto/employee-identity.response.js';
import { RevealIdentityDto } from './dto/reveal-identity.dto.js';
import { UpdateEmployeeIdentityDto } from './dto/update-employee-identity.dto.js';
import { EmployeeIdentityService } from './employee-identity.service.js';

/**
 * Employee Aadhaar, PAN and bank details (T-407, F-052, D-096). Read (masked) and reveal have no
 * `@Roles`: the service lets the Owner and Accounts reach anyone's, everyone else only their own,
 * and answers 403 for another person's before anything is looked up. Write is `employee_identity`
 * edit (default `IDENTITY_ROLES`, T-2125, D-2340), and the service also refuses Accounts their own. Every response is `no-store`.
 */
@Controller('employees/:id/identity')
export class EmployeeIdentityController {
  constructor(private readonly identity: EmployeeIdentityService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: EmployeeIdentityResponse })
  @ApiForbiddenResponse({
    description: 'Not your own, and not the Owner or Accounts.',
  })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  read(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<EmployeeIdentityResponse> {
    return this.identity.read(user, id);
  }

  @Patch()
  @RequirePermission('employee_identity', 'edit')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: EmployeeIdentityResponse })
  @ApiBadRequestResponse({ description: 'A value is not in the right format.' })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Accounts, and never your own.',
  })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeIdentityDto,
  ): Promise<EmployeeIdentityResponse> {
    return this.identity.update(user, id, dto);
  }

  @Post('reveal')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: RevealedIdentityResponse,
    description: 'The full value. The reveal is logged.',
  })
  @ApiForbiddenResponse({
    description: 'Not your own, and not the Owner or Accounts.',
  })
  @ApiNotFoundResponse({
    description: 'No such person, or nothing is stored for this field.',
  })
  reveal(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevealIdentityDto,
  ): Promise<RevealedIdentityResponse> {
    return this.identity.reveal(user, id, dto.field);
  }
}
