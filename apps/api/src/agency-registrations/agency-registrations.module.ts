import { Module } from '@nestjs/common';
import { Clock } from '../auth/login-throttle.js';
import { IntakeThrottle } from '../client-onboarding/intake-throttle.js';
import { IntakeThrottleGuard } from '../client-onboarding/intake-throttle.guard.js';
import { MailModule } from '../mail/mail.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { AgencyRegistrationCleanupRunner } from './agency-registration-cleanup-runner.js';
import { AgencyRegistrationNoticesService } from './agency-registration-notices.service.js';
import { AgencyRegistrationPublicController } from './agency-registration-public.controller.js';
import { AgencyRegistrationPublicService } from './agency-registration-public.service.js';
import { AgencyRegistrationsController } from './agency-registrations.controller.js';
import { AgencyRegistrationsService } from './agency-registrations.service.js';

/**
 * Agency registration (T-821, F-088, D-670): the public signup and email check, and the platform
 * Owner's review that provisions the agency and its first Owner. The public routes have their own
 * `IntakeThrottle` instance (its counters are separate from client onboarding's).
 */
@Module({
  imports: [MailModule, SubscriptionsModule],
  controllers: [
    AgencyRegistrationPublicController,
    AgencyRegistrationsController,
  ],
  providers: [
    AgencyRegistrationPublicService,
    AgencyRegistrationsService,
    AgencyRegistrationNoticesService,
    AgencyRegistrationCleanupRunner,
    IntakeThrottle,
    IntakeThrottleGuard,
    Clock,
  ],
  exports: [AgencyRegistrationCleanupRunner],
})
export class AgencyRegistrationsModule {}
