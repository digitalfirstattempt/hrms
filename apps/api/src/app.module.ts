import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AssistantModule } from './assistant/assistant.module.js';
import { AnnouncementsModule } from './announcements/announcements.module.js';
import { PoliciesModule } from './policies/policies.module.js';
import { EarningComponentsModule } from './earning-components/earning-components.module.js';
import { EmployerContributionComponentsModule } from './employer-contribution-components/employer-contribution-components.module.js';
import { DeductionComponentsModule } from './deduction-components/deduction-components.module.js';
import { PipelineConfigModule } from './pipeline-config/pipeline-config.module.js';
import { RejectionReasonsModule } from './rejection-reasons/rejection-reasons.module.js';
import { TaxModule } from './tax/tax.module.js';
import { DeductionOverridesModule } from './deduction-overrides/deduction-overrides.module.js';
import { EmployerCostExemptionsModule } from './employer-cost-exemptions/employer-cost-exemptions.module.js';
import { PayrollCyclePolicyModule } from './payroll-cycle-policy/payroll-cycle-policy.module.js';
import { ShiftsModule } from './shifts/shifts.module.js';
import { LoginWindowsModule } from './login-windows/login-windows.module.js';
import { PlatformBillingModule } from './platform-billing/platform-billing.module.js';
import { SubscriptionsModule } from './subscriptions/subscriptions.module.js';
import { LimitsModule } from './limits/limits.module.js';
import { AppSettingsModule } from './app-settings/app-settings.module.js';
import { AttendanceModule } from './attendance/attendance.module.js';
import { AttendanceRulesModule } from './attendance-rules/attendance-rules.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CandidateImportModule } from './candidate-import/candidate-import.module.js';
import { CandidatePrivacyModule } from './candidate-privacy/candidate-privacy.module.js';
import { CandidatesModule } from './candidates/candidates.module.js';
import { CustomFieldsModule } from './custom-fields/custom-fields.module.js';
import { ChatModule } from './chat/chat.module.js';
import { PlatformAdminsModule } from './platform-admins/platform-admins.module.js';
import { PlatformNotificationEventsModule } from './platform-notification-events/platform-notification-events.module.js';
import { NotificationEventsModule } from './notification-events/notification-events.module.js';
import { PlatformDashboardModule } from './platform-dashboard/platform-dashboard.module.js';
import { UsageAnalyticsModule } from './usage-analytics/usage-analytics.module.js';
import { AgencyRegistrationsModule } from './agency-registrations/agency-registrations.module.js';
import { ClientOnboardingModule } from './client-onboarding/client-onboarding.module.js';
import { VendorRegistrationModule } from './vendor-registration/vendor-registration.module.js';
import { ClientsModule } from './clients/clients.module.js';
import { RequestedWithMiddleware } from './common/requested-with.middleware.js';
import { AgencyBrandingModule } from './agency-branding/agency-branding.module.js';
import { CompanySettingsModule } from './company-settings/company-settings.module.js';
import { LeavePolicyModule } from './leave-policy/leave-policy.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { AssetsModule } from './assets/assets.module.js';
import { ClientProspectsModule } from './client-prospects/client-prospects.module.js';
import { DataLogModule } from './data-log/data-log.module.js';
import { EmployeesModule } from './employees/employees.module.js';
import { TimesheetsModule } from './timesheets/timesheets.module.js';
import { PayrollDisbursementsModule } from './payroll-disbursements/payroll-disbursements.module.js';
import { CostSheetModule } from './cost-sheet/cost-sheet.module.js';
import { PayrollFundingModule } from './payroll-funding/payroll-funding.module.js';
import { PayrollProfitabilityModule } from './payroll-profitability/payroll-profitability.module.js';
import { ExpensesModule } from './expenses/expenses.module.js';
import { FeedbackModule } from './feedback/feedback.module.js';
import { HealthModule } from './health/health.module.js';
import { InterviewsModule } from './interviews/interviews.module.js';
import { CollectionsModule } from './collections/collections.module.js';
import { SlaModule } from './sla/sla.module.js';
import { InvoiceDraftsModule } from './invoice-drafts/invoice-drafts.module.js';
import { InvoiceNotesModule } from './invoice-notes/invoice-notes.module.js';
import { ClientDepositsModule } from './client-deposits/client-deposits.module.js';
import { BillingDisputesModule } from './billing-disputes/billing-disputes.module.js';
import { WriteOffsModule } from './write-offs/write-offs.module.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { JoiningsModule } from './joinings/joinings.module.js';
import { OfferLettersModule } from './offer-letters/offer-letters.module.js';
import { LeadsModule } from './leads/leads.module.js';
import { MeetingsModule } from './meetings/meetings.module.js';
import { ReplacementCasesModule } from './replacement-cases/replacement-cases.module.js';
import { JobApplicationsModule } from './job-applications/job-applications.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PayrollModule } from './payroll/payroll.module.js';
import { DailyCountsModule } from './daily-counts/daily-counts.module.js';
import { PerformanceModule } from './performance/performance.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { AuditModule } from './audit/audit.module.js';
import { DataMigrationModule } from './data-migration/data-migration.module.js';
import { DataRecoveryModule } from './data-recovery/data-recovery.module.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import { PublicApiModule } from './public-api/public-api.module.js';
import { AutomationModule } from './automation/automation.module.js';
import { RetentionModule } from './retention/retention.module.js';
import { ScheduledReportsModule } from './scheduled-reports/scheduled-reports.module.js';
import { SavedReportFiltersModule } from './saved-report-filters/saved-report-filters.module.js';
import { SavedBuilderReportsModule } from './saved-builder-reports/saved-builder-reports.module.js';
import { PrescreeningModule } from './prescreening/prescreening.module.js';
import { RequirementsModule } from './requirements/requirements.module.js';
import { StageRequestsModule } from './stage-requests/stage-requests.module.js';
import { SubmissionsModule } from './submissions/submissions.module.js';
import { TasksModule } from './tasks/tasks.module.js';
import { IncentivesModule } from './incentives/incentives.module.js';
import { VendorPayoutsModule } from './vendor-payouts/vendor-payouts.module.js';
import { VendorStatementModule } from './vendor-statement/vendor-statement.module.js';
import { VendorDocumentRequestsModule } from './vendor-document-requests/vendor-document-requests.module.js';
import { VendorFilesModule } from './vendor-files/vendor-files.module.js';
import { VendorOnboardingModule } from './vendor-onboarding/vendor-onboarding.module.js';
import { VendorTicketsModule } from './vendor-tickets/vendor-tickets.module.js';
import { SupportRequestsModule } from './support-requests/support-requests.module.js';
import { VendorBroadcastsModule } from './vendor-broadcasts/vendor-broadcasts.module.js';
import { VendorVisibilityModule } from './vendor-visibility/vendor-visibility.module.js';
import { VendorPortalModule } from './vendor-portal/vendor-portal.module.js';
import { VendorsModule } from './vendors/vendors.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
    }),
    PrismaModule,
    AuthModule,
    HealthModule,
    EmployeesModule,
    TimesheetsModule,
    CostSheetModule,
    PayrollFundingModule,
    PayrollProfitabilityModule,
    PayrollDisbursementsModule,
    AssetsModule,
    RequirementsModule,
    PrescreeningModule,
    CandidatesModule,
    CustomFieldsModule,
    CandidateImportModule,
    CandidatePrivacyModule,
    LeadsModule,
    ClientProspectsModule,
    DataLogModule,
    SubmissionsModule,
    StageRequestsModule,
    ClientsModule,
    ExpensesModule,
    PayrollModule,
    AnnouncementsModule,
    ChatModule,
    PoliciesModule,
    FeedbackModule,
    TasksModule,
    MeetingsModule,
    NotificationsModule,
    ReplacementCasesModule,
    JobApplicationsModule,
    AttendanceModule,
    AttendanceRulesModule,
    DashboardModule,
    InterviewsModule,
    JoiningsModule,
    OfferLettersModule,
    CompanySettingsModule,
    AgencyBrandingModule,
    LeavePolicyModule,
    AppSettingsModule,
    DeductionComponentsModule,
    RejectionReasonsModule,
    PipelineConfigModule,
    DeductionOverridesModule,
    EmployerCostExemptionsModule,
    PayrollCyclePolicyModule,
    TaxModule,
    ShiftsModule,
    LoginWindowsModule,
    EarningComponentsModule,
    EmployerContributionComponentsModule,
    InvoicesModule,
    CollectionsModule,
    SlaModule,
    InvoiceDraftsModule,
    InvoiceNotesModule,
    ClientDepositsModule,
    WriteOffsModule,
    BillingDisputesModule,
    PaymentsModule,
    VendorsModule,
    VendorPortalModule,
    VendorBroadcastsModule,
    VendorVisibilityModule,
    VendorPayoutsModule,
    VendorStatementModule,
    VendorTicketsModule,
    SupportRequestsModule,
    IncentivesModule,
    ReportsModule,
    ScheduledReportsModule,
    SavedReportFiltersModule,
    SavedBuilderReportsModule,
    AuditModule,
    DataRecoveryModule,
    DataMigrationModule,
    RetentionModule,
    SubscriptionsModule,
    LimitsModule,
    PlatformBillingModule,
    IntegrationsModule,
    PublicApiModule,
    AutomationModule,
    PerformanceModule,
    DailyCountsModule,
    AssistantModule,
    ClientOnboardingModule,
    VendorRegistrationModule,
    AgencyRegistrationsModule,
    PlatformDashboardModule,
    PlatformAdminsModule,
    PlatformNotificationEventsModule,
    NotificationEventsModule,
    UsageAnalyticsModule,
    VendorDocumentRequestsModule,
    VendorFilesModule,
    VendorOnboardingModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestedWithMiddleware).forRoutes('*splat');
  }
}
