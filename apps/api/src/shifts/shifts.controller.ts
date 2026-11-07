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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { SHIFT_TEMPLATE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { AssignShiftDto } from './dto/assign-shift.dto.js';
import { CreateShiftDto } from './dto/create-shift.dto.js';
import {
  AssignShiftResponse,
  ShiftPage,
  ShiftResponse,
} from './dto/shift.response.js';
import { UpdateShiftDto } from './dto/update-shift.dto.js';
import { ShiftsService } from './shifts.service.js';

/**
 * Named shifts and bulk allocation (T-422, F-059, D-082). Owner only, read and write: shifts decide
 * who may use the app (D-028). One set for the whole agency, so nothing is row-scoped.
 */
@Controller('shifts')
@Roles(...SHIFT_TEMPLATE_ROLES)
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Get()
  @ApiOkResponse({ type: ShiftPage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads them.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<ShiftPage> {
    return this.shifts.list(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: ShiftResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  @ApiUnprocessableEntityResponse({ description: 'Too many shifts.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateShiftDto,
  ): Promise<ShiftResponse> {
    return this.shifts.create(user, body);
  }

  @Patch(':id')
  @ApiOkResponse({ type: ShiftResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes them.' })
  @ApiNotFoundResponse({ description: 'This shift was not found.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateShiftDto,
  ): Promise<ShiftResponse> {
    return this.shifts.update(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: ShiftResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({ description: 'This shift was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ShiftResponse> {
    return this.shifts.archive(user, id);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @ApiOkResponse({ type: AssignShiftResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner assigns shifts.' })
  @ApiNotFoundResponse({
    description: 'This shift, or one of the people, was not found.',
  })
  assign(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AssignShiftDto,
  ): Promise<AssignShiftResponse> {
    return this.shifts.assign(user, id, body);
  }
}
