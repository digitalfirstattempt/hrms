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
import { EMPLOYER_CONTRIBUTION_COMPONENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CreateEmployerCostExemptionDto } from './dto/create-employer-cost-exemption.dto.js';
import { EmployerCostExemptionQuery } from './dto/employer-cost-exemption.query.js';
import {
  EmployerCostExemptionPage,
  EmployerCostExemptionResponse,
} from './dto/employer-cost-exemption.response.js';
import { EmployerCostExemptionsService } from './employer-cost-exemptions.service.js';

/**
 * Per-person exemptions from an employer cost (T-1100, D-1101). The Owner writes; Accounts reads, like the costs themselves.
 * The next payroll run and the cost preview skip the cost for that person; issued payslips keep their lines.
 */
@Controller('employer-cost-exemptions')
export class EmployerCostExemptionsController {
  constructor(private readonly exemptions: EmployerCostExemptionsService) {}

  @Get()
  @RequirePermission('payroll_settings', 'view')
  @ApiOkResponse({ type: EmployerCostExemptionPage })
  @ApiForbiddenResponse({ description: 'Only the Owner and Accounts read.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: EmployerCostExemptionQuery,
  ): Promise<EmployerCostExemptionPage> {
    return this.exemptions.list(user, query);
  }

  @Post()
  @Roles(...EMPLOYER_CONTRIBUTION_COMPONENT_ROLES)
  @ApiCreatedResponse({ type: EmployerCostExemptionResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiNotFoundResponse({ description: 'The person or cost was not found.' })
  @ApiConflictResponse({
    description: 'The person is already exempt from this cost.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateEmployerCostExemptionDto,
  ): Promise<EmployerCostExemptionResponse> {
    return this.exemptions.create(user, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @Roles(...EMPLOYER_CONTRIBUTION_COMPONENT_ROLES)
  @ApiOkResponse({ type: EmployerCostExemptionResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner removes them.' })
  @ApiNotFoundResponse({ description: 'This exemption was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<EmployerCostExemptionResponse> {
    return this.exemptions.archive(user, id);
  }
}
