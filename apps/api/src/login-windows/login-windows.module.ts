import { Module } from '@nestjs/common';
import { LoginWindowsController } from './login-windows.controller.js';
import { LoginWindowsService } from './login-windows.service.js';

@Module({
  controllers: [LoginWindowsController],
  providers: [LoginWindowsService],
})
export class LoginWindowsModule {}
