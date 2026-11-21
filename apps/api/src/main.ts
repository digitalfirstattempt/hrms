import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp, trustProxyHops } from './app.setup.js';
import { FeeRevisionSyncRunner } from './clients/fee-revision-sync-runner.js';
import { RateEscalationNoticeRunner } from './clients/rate-escalation-notice-runner.js';
import { WebhookRunner } from './integrations/webhook-runner.js';
import { AgencyRegistrationCleanupRunner } from './agency-registrations/agency-registration-cleanup-runner.js';
import { ReplacementNoticeRunner } from './notifications/replacement-notice-runner.js';
import { NotificationEmailRunner } from './notification-events/notification-email-runner.js';
import { ShortfallSweepRunner } from './attendance/shortfall-sweep-runner.js';
import { RequirementCoverRunner } from './requirements/requirement-cover-runner.js';
import { ClientCoverRunner } from './clients/client-cover-runner.js';
import { VendorCoverRunner } from './vendors/vendor-cover-runner.js';
import { RetentionRunner } from './retention/retention-runner.js';
import { SubscriptionsRunner } from './subscriptions/subscriptions-runner.js';
import { ScheduledReportRunner } from './scheduled-reports/scheduled-report-runner.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  // A number, never a string: Express reads a string as a list of trusted addresses.
  app.set('trust proxy', trustProxyHops(config));
  configureApp(app);
  app.enableCors({
    origin: config.getOrThrow<string>('WEB_ORIGIN'),
    credentials: true,
  });
  app.enableShutdownHooks();
  await app.listen(config.getOrThrow<string>('API_PORT'));
  // The one in-process minute tick for scheduled report emails (T-811); tests never start it.
  app.get(ScheduledReportRunner).start();
  // The hourly data-retention purge (T-869, replaces the sign-in purge of T-867); tests never start it.
  app.get(RetentionRunner).start();
  // The hourly rate escalation due notice (T-1121); tests never start it.
  app.get(RateEscalationNoticeRunner).start();
  app.get(FeeRevisionSyncRunner).start();
  // The 15 second webhook delivery tick (T-872); tests never start it.
  app.get(WebhookRunner).start();
  // The hourly subscription tick: ends trials, renews or stops paid periods (T-823); tests never start it.
  app.get(SubscriptionsRunner).start();
  app.get(AgencyRegistrationCleanupRunner).start();
  // Starts and ends temporary requirement covers (T-1644); tests never start it.
  app.get(RequirementCoverRunner).start();
  // Starts and ends client-manager covers (T-1901); tests never start it.
  app.get(ClientCoverRunner).start();
  // Starts and ends vendor recruiter covers (T-2315); tests never start it.
  app.get(VendorCoverRunner).start();
  // The hourly replacement deadline reminders (T-1719); tests never start it.
  app.get(ReplacementNoticeRunner).start();
  // The minute tick that sends notification emails and queues unread reminders (T-2148); tests never start it.
  app.get(NotificationEmailRunner).start();
  // Raises the active-hours shortfall at each person's shift end every ten minutes (T-2042); tests never start it.
  app.get(ShortfallSweepRunner).start();
}
await bootstrap();
