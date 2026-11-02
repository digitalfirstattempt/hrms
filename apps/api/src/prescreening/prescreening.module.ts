import { Module } from '@nestjs/common';
import { PrescreeningController } from './prescreening.controller.js';
import { PrescreeningService } from './prescreening.service.js';

@Module({
  controllers: [PrescreeningController],
  providers: [PrescreeningService],
  exports: [PrescreeningService],
})
export class PrescreeningModule {}
