import { Module } from '@nestjs/common';
import { ReplacementCasesController } from './replacement-cases.controller.js';
import { ReplacementCasesService } from './replacement-cases.service.js';

@Module({
  controllers: [ReplacementCasesController],
  providers: [ReplacementCasesService],
})
export class ReplacementCasesModule {}
