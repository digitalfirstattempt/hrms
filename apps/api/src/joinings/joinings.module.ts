import { Module } from '@nestjs/common';
import { JoiningsController } from './joinings.controller.js';
import { JoiningsService } from './joinings.service.js';

@Module({
  controllers: [JoiningsController],
  providers: [JoiningsService],
})
export class JoiningsModule {}
