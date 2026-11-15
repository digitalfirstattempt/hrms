import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { ReplacementCasesController } from './replacement-cases.controller.js';
import { ReplacementCasesService } from './replacement-cases.service.js';
import { ReplacementReminderMailService } from './replacement-reminder-mail.service.js';

@Module({
  imports: [MailModule],
  controllers: [ReplacementCasesController],
  providers: [ReplacementCasesService, ReplacementReminderMailService],
})
export class ReplacementCasesModule {}
