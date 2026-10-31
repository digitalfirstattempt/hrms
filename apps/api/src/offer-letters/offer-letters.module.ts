import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { OfferLetterEmailsController } from './offer-letter-emails.controller.js';
import { OfferLetterEmailsService } from './offer-letter-emails.service.js';
import { OfferLettersController } from './offer-letters.controller.js';
import { OfferLettersService } from './offer-letters.service.js';

@Module({
  imports: [MailModule],
  controllers: [OfferLettersController, OfferLetterEmailsController],
  providers: [OfferLettersService, OfferLetterEmailsService],
})
export class OfferLettersModule {}
