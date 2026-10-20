import { Module } from '@nestjs/common';
import { EarningComponentsController } from './earning-components.controller.js';
import { EarningComponentsService } from './earning-components.service.js';

@Module({
  controllers: [EarningComponentsController],
  providers: [EarningComponentsService],
})
export class EarningComponentsModule {}
