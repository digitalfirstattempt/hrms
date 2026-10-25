import { Module } from '@nestjs/common';
import { EmployerContributionComponentsController } from './employer-contribution-components.controller.js';
import { EmployerContributionComponentsService } from './employer-contribution-components.service.js';

@Module({
  controllers: [EmployerContributionComponentsController],
  providers: [EmployerContributionComponentsService],
})
export class EmployerContributionComponentsModule {}
