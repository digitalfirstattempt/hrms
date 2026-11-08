import { Module } from '@nestjs/common';
import { Clock } from '../auth/login-throttle.js';
import { ClientsModule } from '../clients/clients.module.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { ClientOnboardingController } from './client-onboarding.controller.js';
import { IntakeThrottle } from './intake-throttle.js';
import { IntakeThrottleGuard } from './intake-throttle.guard.js';
import { OnboardingInvitesService } from './onboarding-invites.service.js';
import { OnboardingPublicController } from './onboarding-public.controller.js';
import { OnboardingPublicService } from './onboarding-public.service.js';
import { OnboardingSubmissionsService } from './onboarding-submissions.service.js';
import { MailModule } from '../mail/mail.module.js';
import { LimitsModule } from '../limits/limits.module.js';

/** Client self-onboarding (T-830, F-097, D-324): staff links and review, and the public intake. */
@Module({
  imports: [LimitsModule, ClientsModule, MailModule],
  controllers: [ClientOnboardingController, OnboardingPublicController],
  providers: [
    OnboardingInvitesService,
    OnboardingSubmissionsService,
    OnboardingPublicService,
    IntakeThrottle,
    IntakeThrottleGuard,
    Clock,
    FileStorageService,
  ],
})
export class ClientOnboardingModule {}
