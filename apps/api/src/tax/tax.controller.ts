import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
} from '@nestjs/swagger';
import { TAX_REGIMES, TAX_ROLES, type TaxRegime } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { TaxPeopleQuery } from './dto/tax-people.query.js';
import {
  TaxChangePage,
  TaxConfigResponse,
  TaxPersonPage,
  TaxPersonResponse,
  TaxRegimeResponse,
} from './dto/tax.response.js';
import { UpdateTaxPersonDto } from './dto/update-tax-person.dto.js';
import { UpdateTaxRegimeDto } from './dto/update-tax-regime.dto.js';
import { TaxService } from './tax.service.js';

/**
 * TDS on salary: the Owner's slabs, standard deduction, rebate and cess per regime, and each person's regime
 * (T-751, D-134). Owner only, read and write. The next payroll run reads them; issued payslips keep their TDS.
 */
@Controller('tax')
@Roles(...TAX_ROLES)
export class TaxController {
  constructor(private readonly tax: TaxService) {}

  @Get('config')
  @ApiOkResponse({ type: TaxConfigResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the tax rules.' })
  config(@CurrentUser() user: SessionUser): Promise<TaxConfigResponse> {
    return this.tax.config(user);
  }

  @Put('config/:regime')
  @ApiParam({ name: 'regime', enum: TAX_REGIMES })
  @ApiOkResponse({ type: TaxRegimeResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({
    description: 'Only the Owner changes the tax rules.',
  })
  setConfig(
    @CurrentUser() user: SessionUser,
    @Param('regime', new ParseEnumPipe(TAX_REGIMES)) regime: TaxRegime,
    @Body() body: UpdateTaxRegimeDto,
  ): Promise<TaxRegimeResponse> {
    return this.tax.setConfig(user, regime, body);
  }

  @Get('people')
  @ApiOkResponse({ type: TaxPersonPage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the regimes.' })
  people(
    @CurrentUser() user: SessionUser,
    @Query() query: TaxPeopleQuery,
  ): Promise<TaxPersonPage> {
    return this.tax.people(user, query);
  }

  @Patch('people/:userId')
  @ApiOkResponse({ type: TaxPersonResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes a regime.' })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  setPersonRegime(
    @CurrentUser() user: SessionUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: UpdateTaxPersonDto,
  ): Promise<TaxPersonResponse> {
    return this.tax.setPersonRegime(user, userId, body);
  }

  @Get('changes')
  @ApiOkResponse({ type: TaxChangePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the log.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<TaxChangePage> {
    return this.tax.changes(user, query);
  }
}
