import { AgencyBrandingModule } from '../agency-branding/agency-branding.module.js';
import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { MailModule } from '../mail/mail.module.js';
import { OfferLetterEmailsController } from './offer-letter-emails.controller.js';
import { OfferLetterEmailsService } from './offer-letter-emails.service.js';
import { OfferLettersController } from './offer-letters.controller.js';
import { OfferLettersService } from './offer-letters.service.js';

@Module({
  imports: [AgencyBrandingModule, AppSettingsModule, MailModule],
  controllers: [OfferLettersController, OfferLetterEmailsController],
  providers: [OfferLettersService, OfferLetterEmailsService],
})
export class OfferLettersModule {}
