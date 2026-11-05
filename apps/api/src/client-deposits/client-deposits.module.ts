import { Module } from '@nestjs/common';
import { ClientDepositsController } from './client-deposits.controller.js';
import { ClientDepositsService } from './client-deposits.service.js';

@Module({
  controllers: [ClientDepositsController],
  providers: [ClientDepositsService],
})
export class ClientDepositsModule {}
