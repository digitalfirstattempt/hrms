import { Module } from '@nestjs/common';
import { CostSheetController } from './cost-sheet.controller.js';
import { CostSheetService } from './cost-sheet.service.js';

@Module({
  controllers: [CostSheetController],
  providers: [CostSheetService],
})
export class CostSheetModule {}
