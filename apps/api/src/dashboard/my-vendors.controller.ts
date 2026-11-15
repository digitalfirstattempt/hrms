import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { MyVendorsResponse } from './dto/my-vendors.response.js';
import { MyVendorsService } from './my-vendors.service.js';

/** The Recruiter dashboard's partner card (T-1795, Excel ORG-009): Recruiters only. */
@Controller('dashboard/my-vendors')
@Roles('RECRUITER')
export class MyVendorsController {
  constructor(private readonly vendors: MyVendorsService) {}

  @Get()
  @ApiOkResponse({ type: MyVendorsResponse })
  get(@CurrentUser() user: SessionUser): Promise<MyVendorsResponse> {
    return this.vendors.get(user);
  }
}
