import { Module } from '@nestjs/common';
import { DeductionComponentsController } from './deduction-components.controller.js';
import { DeductionComponentsService } from './deduction-components.service.js';

@Module({
  controllers: [DeductionComponentsController],
  providers: [DeductionComponentsService],
})
export class DeductionComponentsModule {}
