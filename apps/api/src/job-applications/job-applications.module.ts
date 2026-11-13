import { Module } from '@nestjs/common';
import { Clock } from '../auth/login-throttle.js';
import { IntakeThrottle } from '../client-onboarding/intake-throttle.js';
import { IntakeThrottleGuard } from '../client-onboarding/intake-throttle.guard.js';
import {
  JobApplicationsController,
  PublicJobsController,
} from './job-applications.controller.js';
import { JobApplicationsService } from './job-applications.service.js';

/** Public job posting and the Applications tab (T-1645, D-1190). */
@Module({
  controllers: [PublicJobsController, JobApplicationsController],
  providers: [
    JobApplicationsService,
    IntakeThrottle,
    IntakeThrottleGuard,
    Clock,
  ],
})
export class JobApplicationsModule {}
