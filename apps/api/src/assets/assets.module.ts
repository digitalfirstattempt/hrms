import { Module } from '@nestjs/common';
import { AssetsController } from './assets.controller.js';
import { AssetsService } from './assets.service.js';
import { EmployeeAssetsController } from './employee-assets.controller.js';
import { EmployeeAssetsService } from './employee-assets.service.js';

@Module({
  controllers: [AssetsController, EmployeeAssetsController],
  providers: [AssetsService, EmployeeAssetsService],
})
export class AssetsModule {}
