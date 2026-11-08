import { Module } from '@nestjs/common';
import { EmployerCostExemptionsController } from './employer-cost-exemptions.controller.js';
import { EmployerCostExemptionsService } from './employer-cost-exemptions.service.js';

@Module({
  controllers: [EmployerCostExemptionsController],
  providers: [EmployerCostExemptionsService],
})
export class EmployerCostExemptionsModule {}
