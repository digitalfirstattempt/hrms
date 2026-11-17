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
} from '@nestjs/swagger';
import { DEDUCTION_COMPONENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { DeductionOverridesService } from './deduction-overrides.service.js';
import { CreateDeductionOverrideDto } from './dto/create-deduction-override.dto.js';
import { DeductionOverrideQuery } from './dto/deduction-override.query.js';
import {
  DeductionOverrideChangePage,
  DeductionOverridePage,
  DeductionOverrideResponse,
} from './dto/deduction-override.response.js';
import { UpdateDeductionOverrideDto } from './dto/update-deduction-override.dto.js';

/**
 * Per-person exceptions to the payroll deductions (T-752, D-085). Owner only, read and write, like
 * the components themselves. The next payroll run reads them; issued payslips keep their lines.
 */
@Controller('deduction-overrides')
@Roles(...DEDUCTION_COMPONENT_ROLES)
export class DeductionOverridesController {
  constructor(private readonly overrides: DeductionOverridesService) {}

  @Get()
  @ApiOkResponse({ type: DeductionOverridePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads them.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: DeductionOverrideQuery,
  ): Promise<DeductionOverridePage> {
    return this.overrides.list(user, query);
  }

  @Get('changes')
  @ApiOkResponse({ type: DeductionOverrideChangePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the log.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<DeductionOverrideChangePage> {
    return this.overrides.changes(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: DeductionOverrideResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiNotFoundResponse({
    description: 'The person or deduction was not found.',
  })
  @ApiConflictResponse({
    description: 'The person already has one for this deduction.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateDeductionOverrideDto,
  ): Promise<DeductionOverrideResponse> {
    return this.overrides.create(user, body);
  }

  @Patch(':id')
  @ApiOkResponse({ type: DeductionOverrideResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes them.' })
  @ApiNotFoundResponse({ description: 'This exception was not found.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateDeductionOverrideDto,
  ): Promise<DeductionOverrideResponse> {
    return this.overrides.update(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: DeductionOverrideResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({ description: 'This exception was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DeductionOverrideResponse> {
    return this.overrides.archive(user, id);
  }
}
