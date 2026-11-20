import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RecruiterConversionResponse } from './dto/recruiter-conversion.response.js';
import { RecruiterConversionService } from './recruiter-conversion.service.js';

/** The Owner and Manager dashboard's recruiter-wise conversion card (T-2152, Excel ORG-007). */
@Controller('dashboard/recruiter-conversion')
@Roles('BOSS', 'MANAGER')
export class RecruiterConversionController {
  constructor(private readonly conversion: RecruiterConversionService) {}

  @Get()
  @ApiOkResponse({ type: RecruiterConversionResponse })
  get(@CurrentUser() user: SessionUser): Promise<RecruiterConversionResponse> {
    return this.conversion.get(user);
  }
}
