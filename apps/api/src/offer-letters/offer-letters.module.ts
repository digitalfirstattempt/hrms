import { Module } from '@nestjs/common';
import { OfferLettersController } from './offer-letters.controller.js';
import { OfferLettersService } from './offer-letters.service.js';

@Module({
  controllers: [OfferLettersController],
  providers: [OfferLettersService],
})
export class OfferLettersModule {}
