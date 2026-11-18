import { Module } from '@nestjs/common';
import { Clock } from '../auth/login-throttle.js';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { IntakeThrottle } from '../client-onboarding/intake-throttle.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { LimitsModule } from '../limits/limits.module.js';
import { SubmissionsModule } from '../submissions/submissions.module.js';
import {
  JobApplicationsController,
  PublicJobsController,
} from './job-applications.controller.js';
import { JobApplicationsService } from './job-applications.service.js';
import { JobApplyThrottleGuard } from './job-apply-throttle.guard.js';

/** Public job posting and the Applications tab (T-1645, D-1190), conversion to a candidate (T-1712), in one step with a submission (T-2095). */
@Module({
  imports: [
    CandidatesModule,
    LimitsModule,
    IntegrationsModule,
    SubmissionsModule,
  ],
  controllers: [PublicJobsController, JobApplicationsController],
  providers: [
    JobApplicationsService,
    IntakeThrottle,
    JobApplyThrottleGuard,
    FileStorageService,
    Clock,
  ],
})
export class JobApplicationsModule {}
