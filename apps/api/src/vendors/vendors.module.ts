import { Module } from '@nestjs/common';
import { VendorPerformanceService } from './vendor-performance.service.js';
import { VendorsController } from './vendors.controller.js';
import { VendorsService } from './vendors.service.js';

@Module({
  controllers: [VendorsController],
  providers: [VendorsService, VendorPerformanceService],
})
export class VendorsModule {}
