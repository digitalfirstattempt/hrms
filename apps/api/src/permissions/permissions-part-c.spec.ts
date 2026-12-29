import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import {
  defaultPermissionRoles,
  isGrantablePermission,
  isPermissionAction,
  isPermissionModule,
  permissionActionsOf,
  ROLES,
  type Role,
} from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { AnnouncementsController } from '../announcements/announcements.controller.js';
import { BillingDisputesController } from '../billing-disputes/billing-disputes.controller.js';
import { CandidateFieldsController } from '../candidates/candidate-fields.controller.js';
import { CandidateMergeController } from '../candidates/candidate-merge.controller.js';
import { ReengagementController } from '../candidates/reengagement.controller.js';
import { ClientDepositsController } from '../client-deposits/client-deposits.controller.js';
import { AllClientEscalationsController } from '../clients/all-client-escalations.controller.js';
import { ClientEscalationsController } from '../clients/client-escalations.controller.js';
import { AgreementRenewalsController } from '../clients/client-agreement-renewals.controller.js';
import { ClientAgreementRenewalsController } from '../clients/client-agreement-renewals.controller.js';
import { ClientAgreementsController } from '../clients/client-agreements.controller.js';
import { ClientBillingMinimumController } from '../clients/client-billing-minimum.controller.js';
import { ClientSiteBillingController } from '../clients/client-site-billing.controller.js';
import { ClientCommercialController } from '../clients/client-commercial.controller.js';
import { ClientContactsController } from '../clients/client-contacts.controller.js';
import { ClientCoversController } from '../clients/client-covers.controller.js';
import { ClientSubmissionFieldsController } from '../clients/client-submission-fields.controller.js';
import { ClientCustomFieldsController } from '../clients/client-custom-fields.controller.js';
import { ClientDocumentsController } from '../clients/client-documents.controller.js';
import { ClientGstCertificatesController } from '../clients/client-gst-certificates.controller.js';
import { RateEscalationsController } from '../clients/client-rate-escalations.controller.js';
import { ClientRateEscalationsController } from '../clients/client-rate-escalations.controller.js';
import { FeeRevisionsController } from '../clients/fee-revisions.controller.js';
import { CollectionsController } from '../collections/collections.controller.js';
import { DailyCountsController } from '../daily-counts/daily-counts.controller.js';
import { EmployerContributionComponentsController } from '../employer-contribution-components/employer-contribution-components.controller.js';
import { EmployerCostExemptionsController } from '../employer-cost-exemptions/employer-cost-exemptions.controller.js';
import { PayrollCyclePolicyController } from '../payroll-cycle-policy/payroll-cycle-policy.controller.js';
import { FeedbackController } from '../feedback/feedback.controller.js';
import { IncentiveRulesController } from '../incentives/incentive-rules.controller.js';
import { IncentivesController } from '../incentives/incentives.controller.js';
import { InvoiceDraftsController } from '../invoice-drafts/invoice-drafts.controller.js';
import { InvoiceNotesController } from '../invoice-notes/invoice-notes.controller.js';
import { StaffingExtraDefaultsController } from '../invoices/staffing-extra-defaults.controller.js';
import { StaffingExtrasController } from '../invoices/staffing-extras.controller.js';
import { MeetingsController } from '../meetings/meetings.controller.js';
import { ReceiptsController } from '../payments/receipts.controller.js';
import { SettlementPaymentsController } from '../payroll-disbursements/settlement-payments.controller.js';
import { PerformanceController } from '../performance/performance.controller.js';
import { PoliciesController } from '../policies/policies.controller.js';
import { PrescreeningController } from '../prescreening/prescreening.controller.js';
import { RejectionReasonsController } from '../rejection-reasons/rejection-reasons.controller.js';
import { ReplacementCasesController } from '../replacement-cases/replacement-cases.controller.js';
import { StageRequestsController } from '../stage-requests/stage-requests.controller.js';
import { TimesheetsController } from '../timesheets/timesheets.controller.js';
import { VendorBroadcastsController } from '../vendor-broadcasts/vendor-broadcasts.controller.js';
import { VendorDocumentRequestsController } from '../vendor-document-requests/vendor-document-requests.controller.js';
import { VendorFilesController } from '../vendor-files/vendor-files.controller.js';
import { VendorAllDocumentsController } from '../vendor-files/vendor-files.controller.js';
import { VendorOnboardingController } from '../vendor-onboarding/vendor-onboarding.controller.js';
import { VendorPayoutsController } from '../vendor-payouts/vendor-payouts.controller.js';
import { VendorRegistrationController } from '../vendor-registration/vendor-registration.controller.js';
import { VendorRegistrationPublicPageController } from '../vendor-registration/vendor-registration.controller.js';
import { VendorStatementController } from '../vendor-statement/vendor-statement.controller.js';
import { VendorTicketsController } from '../vendor-tickets/vendor-tickets.controller.js';
import { VendorVisibilityController } from '../vendor-visibility/vendor-visibility.controller.js';
import { VendorAgreementTermsController } from '../vendors/vendor-agreement-terms.controller.js';
import { VendorCoversController } from '../vendors/vendor-covers.controller.js';
import { VendorDraftsController } from '../vendors/vendor-drafts.controller.js';
import { VendorRecruitersController } from '../vendors/vendor-recruiters.controller.js';
import { VendorSeatsController } from '../vendors/vendor-seats.controller.js';
import { WriteOffsController } from '../write-offs/write-offs.controller.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { PermissionGuard } from './permission.guard.js';
import { PermissionsService } from './permissions.service.js';
import {
  PERMISSION_KEY,
  type RequiredPermission,
} from './require-permission.decorator.js';

/**
 * The role matrix of T-2135 (D-22135), written down from the code before the move and never read from
 * `PERMISSION_MODULES`: B Owner, M Manager, T Team Lead, R Recruiter, A Accounts. The last column is what guards the
 * route now: `module.action`, `@Roles` (stays: Owner only, or the caller's own record) or `open` (any staff session,
 * as before). A new route of these controllers needs a row here.
 */
type Row = [handler: string, route: string, roles: string, guard: string];
type Controller = { name: string; prototype: object };
const MATRIX: [Controller, Row[]][] = [
  [
    AnnouncementsController,
    [
      ['list', 'GET /announcements', 'BMTRA', 'open'],
      ['create', 'POST /announcements', 'BMT', 'announcements.create'],
      ['vote', 'POST /announcements/:id/vote', 'BMTRA', 'open'],
      [
        'archive',
        'POST /announcements/:id/archive',
        'BMT',
        'announcements.delete',
      ],
    ],
  ],
  [
    BillingDisputesController,
    [
      ['list', 'GET /billing-disputes', 'BMA', 'billing_disputes.view'],
      ['get', 'GET /billing-disputes/:id', 'BMA', 'billing_disputes.view'],
      ['record', 'POST /billing-disputes', 'BA', 'billing_disputes.create'],
      [
        'propose',
        'POST /billing-disputes/:id/propose',
        'BA',
        'billing_disputes.edit',
      ],
      [
        'approve',
        'POST /billing-disputes/:id/approve',
        'BM',
        'billing_disputes.approve',
      ],
      [
        'decline',
        'POST /billing-disputes/:id/decline',
        'BM',
        'billing_disputes.approve',
      ],
      [
        'withdraw',
        'POST /billing-disputes/:id/withdraw',
        'BA',
        'billing_disputes.edit',
      ],
      [
        'attach',
        'POST /billing-disputes/:id/attachments',
        'BA',
        'billing_disputes.edit',
      ],
      [
        'attachment',
        'GET /billing-disputes/:id/attachments/:attachmentId',
        'BMA',
        'billing_disputes.view',
      ],
    ],
  ],
  [
    CandidateFieldsController,
    [
      ['list', 'GET /candidate-fields', 'BMTR', 'candidates.view'],
      ['create', 'POST /candidate-fields', 'B', '@Roles'],
      ['update', 'PATCH /candidate-fields/:id', 'B', '@Roles'],
      ['archive', 'POST /candidate-fields/:id/archive', 'B', '@Roles'],
    ],
  ],
  [
    CandidateMergeController,
    [
      [
        'preview',
        'GET /candidates/:candidateId/merge-preview',
        'BM',
        'candidate_merge.view',
      ],
      [
        'merge',
        'POST /candidates/:candidateId/merge',
        'BM',
        'candidate_merge.create',
      ],
      [
        'list',
        'GET /candidates/:candidateId/merges',
        'BM',
        'candidate_merge.view',
      ],
      [
        'undo',
        'POST /candidates/:candidateId/merges/:mergeId/undo',
        'B',
        '@Roles',
      ],
    ],
  ],
  [
    ReengagementController,
    [
      ['list', 'GET /re-engagement', 'BMTR', 'reengagement.view'],
      [
        'contacts',
        'GET /candidates/:candidateId/contacts',
        'BMTR',
        'reengagement.view',
      ],
      [
        'log',
        'POST /candidates/:candidateId/contacts',
        'BMTR',
        'reengagement.create',
      ],
      [
        'logMany',
        'POST /candidate-contacts/bulk',
        'BMTR',
        'reengagement.create',
      ],
      [
        'reverse',
        'POST /candidates/:candidateId/contacts/:contactId/reverse',
        'B',
        '@Roles',
      ],
    ],
  ],
  [
    ClientDepositsController,
    [
      ['list', 'GET /client-deposits', 'BMA', 'client_deposits.view'],
      ['get', 'GET /client-deposits/:id', 'BMA', 'client_deposits.view'],
      [
        'entries',
        'GET /client-deposits/:id/entries',
        'BMA',
        'client_deposits.view',
      ],
      ['open', 'POST /client-deposits', 'BA', 'client_deposits.create'],
      [
        'record',
        'POST /client-deposits/:id/entries',
        'BA',
        'client_deposits.edit',
      ],
      [
        'reverse',
        'POST /client-deposits/:id/entries/:entryId/reverse',
        'BA',
        'client_deposits.delete',
      ],
      [
        'close',
        'POST /client-deposits/:id/close',
        'BA',
        'client_deposits.edit',
      ],
    ],
  ],
  [
    AllClientEscalationsController,
    [['list', 'GET /client-escalations', 'BM', 'client_escalations.view']],
  ],
  [
    ClientEscalationsController,
    [
      [
        'list',
        'GET /clients/:clientId/escalations',
        'BM',
        'client_escalations.view',
      ],
      [
        'raise',
        'POST /clients/:clientId/escalations',
        'BM',
        'client_escalations.create',
      ],
      [
        'resolve',
        'POST /clients/:clientId/escalations/:id/resolve',
        'BM',
        'client_escalations.edit',
      ],
    ],
  ],
  [
    AgreementRenewalsController,
    [['list', 'GET /agreement-renewals', 'BMTA', 'client_agreements.view']],
  ],
  [
    ClientAgreementRenewalsController,
    [
      [
        'renew',
        'POST /clients/:clientId/agreements/:id/renew',
        'BM',
        'client_agreements.edit',
      ],
      [
        'mark',
        'POST /clients/:clientId/agreements/:id/renewal-status',
        'BM',
        'client_agreements.edit',
      ],
      [
        'changes',
        'GET /clients/:clientId/agreements/:id/renewal-changes',
        'BMTA',
        'client_agreements.view',
      ],
    ],
  ],
  [
    ClientAgreementsController,
    [
      [
        'list',
        'GET /clients/:clientId/agreements',
        'BMTA',
        'client_agreements.view',
      ],
      [
        'create',
        'POST /clients/:clientId/agreements',
        'BM',
        'client_agreements.create',
      ],
      [
        'update',
        'PATCH /clients/:clientId/agreements/:id',
        'BM',
        'client_agreements.edit',
      ],
      [
        'archive',
        'POST /clients/:clientId/agreements/:id/archive',
        'BM',
        'client_agreements.delete',
      ],
      [
        'versions',
        'GET /clients/:clientId/agreements/:id/versions',
        'BMTA',
        'client_agreements.view',
      ],
      [
        'upload',
        'POST /clients/:clientId/agreements/:id/versions',
        'BM',
        'client_agreements.edit',
      ],
      [
        'download',
        'GET /clients/:clientId/agreements/:id/versions/:version/file',
        'BMTA',
        'client_agreements.view',
      ],
    ],
  ],
  [
    ClientBillingMinimumController,
    [
      [
        'get',
        'GET /clients/:clientId/billing-minimum',
        'BMA',
        'client_billing_rules.view',
      ],
      ['set', 'PUT /clients/:clientId/billing-minimum', 'B', '@Roles'],
      [
        'exceptions',
        'GET /clients/:clientId/billing-minimum/exceptions',
        'BMA',
        'client_billing_rules.view',
      ],
      [
        'addException',
        'POST /clients/:clientId/billing-minimum/exceptions',
        'B',
        '@Roles',
      ],
      [
        'cancelException',
        'POST /clients/:clientId/billing-minimum/exceptions/:id/cancel',
        'B',
        '@Roles',
      ],
      [
        'changes',
        'GET /clients/:clientId/billing-minimum/changes',
        'BMA',
        'client_billing_rules.view',
      ],
      [
        'listRequests',
        'GET /clients/:clientId/billing-minimum/requests',
        'BMA',
        'client_billing_rules.view',
      ],
      [
        'request',
        'POST /clients/:clientId/billing-minimum/requests',
        'M',
        'client_billing_rules.create',
      ],
      [
        'approveRequest',
        'POST /clients/:clientId/billing-minimum/requests/:id/approve',
        'B',
        '@Roles',
      ],
      [
        'rejectRequest',
        'POST /clients/:clientId/billing-minimum/requests/:id/reject',
        'B',
        '@Roles',
      ],
      [
        'withdrawRequest',
        'POST /clients/:clientId/billing-minimum/requests/:id/withdraw',
        'M',
        'client_billing_rules.create',
      ],
    ],
  ],
  [
    ClientSiteBillingController,
    [
      [
        'get',
        'GET /clients/:clientId/site-billing',
        'BMA',
        'client_billing_rules.view',
      ],
      ['set', 'PUT /clients/:clientId/site-billing', 'B', '@Roles'],
      [
        'changes',
        'GET /clients/:clientId/site-billing/changes',
        'BMA',
        'client_billing_rules.view',
      ],
    ],
  ],
  [
    ClientCommercialController,
    [
      [
        'get',
        'GET /clients/:clientId/commercial-terms',
        'BMA',
        'client_commercial.view',
      ],
      ['set', 'PUT /clients/:clientId/commercial-terms', 'B', '@Roles'],
      [
        'history',
        'GET /clients/:clientId/commercial-terms/history',
        'BMA',
        'client_commercial.view',
      ],
      [
        'quote',
        'GET /clients/:clientId/commercial-terms/quote',
        'BMA',
        'client_commercial.view',
      ],
      [
        'staffingQuote',
        'GET /clients/:clientId/commercial-terms/staffing-quote',
        'BMA',
        'client_commercial.view',
      ],
    ],
  ],
  [
    ClientContactsController,
    [
      [
        'list',
        'GET /clients/:clientId/contacts',
        'BMTA',
        'client_contacts.view',
      ],
      [
        'create',
        'POST /clients/:clientId/contacts',
        'BM',
        'client_contacts.create',
      ],
      [
        'update',
        'PATCH /clients/:clientId/contacts/:id',
        'BM',
        'client_contacts.edit',
      ],
      [
        'archive',
        'POST /clients/:clientId/contacts/:id/archive',
        'BM',
        'client_contacts.delete',
      ],
    ],
  ],
  [
    ClientCoversController,
    [
      ['list', 'GET /clients/:id/covers', 'BM', 'client_covers.view'],
      ['create', 'POST /clients/:id/covers', 'BM', 'client_covers.create'],
      [
        'cancel',
        'POST /clients/:id/covers/:coverId/cancel',
        'BM',
        'client_covers.delete',
      ],
    ],
  ],
  [
    ClientSubmissionFieldsController,
    [
      [
        'get',
        'GET /clients/:clientId/submission-fields',
        'BM',
        'client_submission_fields.view',
      ],
      [
        'set',
        'PUT /clients/:clientId/submission-fields',
        'BM',
        'client_submission_fields.edit',
      ],
      [
        'history',
        'GET /clients/:clientId/submission-fields/history',
        'BM',
        'client_submission_fields.view',
      ],
    ],
  ],
  [
    ClientCustomFieldsController,
    [
      [
        'list',
        'GET /clients/:clientId/custom-submission-fields',
        'BM',
        'client_submission_fields.view',
      ],
      [
        'create',
        'POST /clients/:clientId/custom-submission-fields',
        'BM',
        'client_submission_fields.create',
      ],
      [
        'history',
        'GET /clients/:clientId/custom-submission-fields/history',
        'BM',
        'client_submission_fields.view',
      ],
      [
        'update',
        'PATCH /clients/:clientId/custom-submission-fields/:id',
        'BM',
        'client_submission_fields.edit',
      ],
      [
        'archive',
        'POST /clients/:clientId/custom-submission-fields/:id/archive',
        'BM',
        'client_submission_fields.delete',
      ],
    ],
  ],
  [
    ClientDocumentsController,
    [
      [
        'list',
        'GET /clients/:clientId/documents',
        'BMTA',
        'client_documents.view',
      ],
      [
        'upload',
        'POST /clients/:clientId/documents',
        'BM',
        'client_documents.create',
      ],
      [
        'download',
        'GET /clients/:clientId/documents/:id/file',
        'BMTA',
        'client_documents.view',
      ],
      [
        'archive',
        'POST /clients/:clientId/documents/:id/archive',
        'BM',
        'client_documents.delete',
      ],
    ],
  ],
  [
    ClientGstCertificatesController,
    [
      [
        'list',
        'GET /clients/:clientId/gst-certificates',
        'BMTA',
        'client_documents.view',
      ],
      [
        'upload',
        'POST /clients/:clientId/gst-certificates',
        'BM',
        'client_documents.create',
      ],
      [
        'download',
        'GET /clients/:clientId/gst-certificates/:version/file',
        'BMTA',
        'client_documents.view',
      ],
    ],
  ],
  [
    RateEscalationsController,
    [['list', 'GET /rate-escalations', 'BMTA', 'client_rate_escalations.view']],
  ],
  [
    ClientRateEscalationsController,
    [
      [
        'list',
        'GET /clients/:clientId/rate-escalations',
        'BMTA',
        'client_rate_escalations.view',
      ],
      [
        'create',
        'POST /clients/:clientId/rate-escalations',
        'BM',
        'client_rate_escalations.create',
      ],
      [
        'propose',
        'POST /clients/:clientId/rate-escalations/:id/propose',
        'BM',
        'client_rate_escalations.edit',
      ],
      [
        'skip',
        'POST /clients/:clientId/rate-escalations/:id/skip',
        'BM',
        'client_rate_escalations.edit',
      ],
      [
        'end',
        'POST /clients/:clientId/rate-escalations/:id/end',
        'BM',
        'client_rate_escalations.edit',
      ],
      [
        'changes',
        'GET /clients/:clientId/rate-escalations/:id/changes',
        'BMTA',
        'client_rate_escalations.view',
      ],
    ],
  ],
  [
    FeeRevisionsController,
    [
      [
        'list',
        'GET /clients/:clientId/fee-revisions',
        'BMA',
        'client_fee_revisions.view',
      ],
      [
        'inForce',
        'GET /clients/:clientId/fee-revisions/in-force',
        'BMA',
        'client_fee_revisions.view',
      ],
      [
        'request',
        'POST /clients/:clientId/fee-revisions',
        'BM',
        'client_fee_revisions.create',
      ],
      [
        'approve',
        'POST /clients/:clientId/fee-revisions/:id/approve',
        'BM',
        'client_fee_revisions.approve',
      ],
      [
        'reject',
        'POST /clients/:clientId/fee-revisions/:id/reject',
        'BM',
        'client_fee_revisions.approve',
      ],
      [
        'cancel',
        'POST /clients/:clientId/fee-revisions/:id/cancel',
        'BM',
        'client_fee_revisions.create',
      ],
    ],
  ],
  [
    CollectionsController,
    [
      ['list', 'GET /collections', 'BMA', 'collections.view'],
      [
        'commitments',
        'GET /collections/:invoiceId/commitments',
        'BMA',
        'collections.view',
      ],
      [
        'record',
        'POST /collections/:invoiceId/commitments',
        'BA',
        'collections.create',
      ],
      [
        'close',
        'POST /collections/:invoiceId/commitments/:id/close',
        'BA',
        'collections.edit',
      ],
      [
        'escalations',
        'GET /collections/:invoiceId/escalations',
        'BMA',
        'collections.view',
      ],
      [
        'raise',
        'POST /collections/:invoiceId/escalations',
        'BA',
        'collections.create',
      ],
      [
        'resolve',
        'POST /collections/:invoiceId/escalations/:id/resolve',
        'BM',
        'collections.approve',
      ],
    ],
  ],
  [
    DailyCountsController,
    [
      ['mine', 'GET /daily-counts/me', 'MTR', '@Roles'],
      ['saveMine', 'PUT /daily-counts/me', 'MTR', '@Roles'],
      [
        'ofPerson',
        'GET /daily-counts/people/:userId',
        'BMT',
        'daily_counts.view',
      ],
      ['correct', 'PUT /daily-counts', 'B', '@Roles'],
    ],
  ],
  [
    EmployerContributionComponentsController,
    [
      [
        'list',
        'GET /employer-contribution-components',
        'BA',
        'payroll_settings.view',
      ],
      [
        'preview',
        'GET /employer-contribution-components/preview',
        'BA',
        'payroll_settings.view',
      ],
      [
        'changes',
        'GET /employer-contribution-components/changes',
        'BA',
        'payroll_settings.view',
      ],
      ['create', 'POST /employer-contribution-components', 'B', '@Roles'],
      ['update', 'PATCH /employer-contribution-components/:id', 'B', '@Roles'],
      [
        'revise',
        'POST /employer-contribution-components/:id/versions',
        'B',
        '@Roles',
      ],
      [
        'archive',
        'POST /employer-contribution-components/:id/archive',
        'B',
        '@Roles',
      ],
    ],
  ],
  [
    EmployerCostExemptionsController,
    [
      ['list', 'GET /employer-cost-exemptions', 'BA', 'payroll_settings.view'],
      ['create', 'POST /employer-cost-exemptions', 'B', '@Roles'],
      ['archive', 'POST /employer-cost-exemptions/:id/archive', 'B', '@Roles'],
    ],
  ],
  [
    PayrollCyclePolicyController,
    [
      ['list', 'GET /payroll-cycle-policies', 'BA', 'payroll_settings.view'],
      [
        'forMonth',
        'GET /payroll-cycle-policies/for-month',
        'BA',
        'payroll_settings.view',
      ],
      ['create', 'POST /payroll-cycle-policies', 'B', '@Roles'],
    ],
  ],
  [
    FeedbackController,
    [
      ['list', 'GET /feedback', 'BMTR', 'feedback.view'],
      ['create', 'POST /feedback', 'R', 'feedback.create'],
      ['review', 'POST /feedback/:id/review', 'BMT', 'feedback.approve'],
    ],
  ],
  [
    IncentiveRulesController,
    [
      ['list', 'GET /incentive-rules', 'BM', 'incentive_rules.view'],
      ['create', 'POST /incentive-rules', 'BM', 'incentive_rules.create'],
      ['update', 'PATCH /incentive-rules/:id', 'BM', 'incentive_rules.edit'],
      [
        'archive',
        'POST /incentive-rules/:id/archive',
        'BM',
        'incentive_rules.delete',
      ],
    ],
  ],
  [
    IncentivesController,
    [
      ['list', 'GET /incentives', 'BMTRA', 'incentives.view'],
      ['earnings', 'GET /incentives/earnings', 'BMTRA', 'incentives.view'],
      [
        'expected',
        'GET /incentives/expected',
        'BMTR',
        'incentive_forecast.view',
      ],
      ['refresh', 'POST /incentives/refresh', 'BM', 'incentives.edit'],
      ['approve', 'POST /incentives/:id/approve', 'BM', 'incentives.approve'],
      ['reject', 'POST /incentives/:id/reject', 'BM', 'incentives.approve'],
      ['cancel', 'POST /incentives/:id/cancel', 'BM', 'incentives.approve'],
      ['pay', 'POST /incentives/:id/pay', 'BA', 'incentive_payments.create'],
      [
        'reverse',
        'POST /incentives/:id/reverse',
        'BA',
        'incentive_payments.delete',
      ],
    ],
  ],
  [
    InvoiceDraftsController,
    [
      ['list', 'GET /invoice-drafts', 'BMA', 'invoice_drafts.view'],
      ['findOne', 'GET /invoice-drafts/:id', 'BMA', 'invoice_drafts.view'],
      [
        'changes',
        'GET /invoice-drafts/:id/changes',
        'BMA',
        'invoice_drafts.view',
      ],
      ['create', 'POST /invoice-drafts', 'BA', 'invoice_drafts.create'],
      [
        'createStaffing',
        'POST /invoice-drafts/staffing',
        'BA',
        'invoice_drafts.create',
      ],
      ['update', 'PATCH /invoice-drafts/:id', 'BA', 'invoice_drafts.edit'],
      [
        'submit',
        'POST /invoice-drafts/:id/submit',
        'BA',
        'invoice_drafts.edit',
      ],
      [
        'approve',
        'POST /invoice-drafts/:id/approve',
        'BM',
        'invoice_drafts.approve',
      ],
      [
        'reject',
        'POST /invoice-drafts/:id/reject',
        'BM',
        'invoice_drafts.approve',
      ],
      [
        'cancel',
        'POST /invoice-drafts/:id/cancel',
        'BA',
        'invoice_drafts.edit',
      ],
      [
        'issue',
        'POST /invoice-drafts/:id/issue',
        'BA',
        'invoice_drafts.edit + invoices.create',
      ],
    ],
  ],
  [
    InvoiceNotesController,
    [
      ['list', 'GET /invoice-notes', 'BMA', 'invoice_notes.view'],
      [
        'replacementLines',
        'GET /invoice-notes/replacement-lines',
        'BA',
        'invoice_notes.create',
      ],
      ['raise', 'POST /invoice-notes', 'BA', 'invoice_notes.create'],
      ['markPaid', 'POST /invoice-notes/:id/paid', 'BA', 'invoice_notes.edit'],
      [
        'markUnpaid',
        'POST /invoice-notes/:id/unpaid',
        'BA',
        'invoice_notes.edit',
      ],
    ],
  ],
  [
    StaffingExtraDefaultsController,
    [
      [
        'list',
        'GET /clients/:clientId/staffing-extra-defaults',
        'BMA',
        'staffing_extras.view',
      ],
      [
        'set',
        'PUT /clients/:clientId/staffing-extra-defaults',
        'BA',
        'staffing_extras.edit',
      ],
      [
        'clear',
        'DELETE /clients/:clientId/staffing-extra-defaults/:kind',
        'BA',
        'staffing_extras.edit',
      ],
    ],
  ],
  [
    StaffingExtrasController,
    [
      [
        'list',
        'GET /clients/:clientId/staffing-extras',
        'BMA',
        'staffing_extras.view',
      ],
      [
        'changes',
        'GET /clients/:clientId/staffing-extras/changes',
        'BMA',
        'staffing_extras.view',
      ],
      [
        'record',
        'POST /clients/:clientId/staffing-extras',
        'BA',
        'staffing_extras.create',
      ],
      [
        'approve',
        'POST /clients/:clientId/staffing-extras/:id/approve',
        'BA',
        'staffing_extras.approve',
      ],
      [
        'cancel',
        'POST /clients/:clientId/staffing-extras/:id/cancel',
        'BA',
        'staffing_extras.delete',
      ],
    ],
  ],
  [
    MeetingsController,
    [
      ['list', 'GET /meetings', 'BMTR', 'meetings.view'],
      ['create', 'POST /meetings', 'BMT', 'meetings.create'],
      ['update', 'PATCH /meetings/:id', 'BMT', 'meetings.edit'],
      ['archive', 'POST /meetings/:id/archive', 'BMT', 'meetings.delete'],
    ],
  ],
  [
    ReceiptsController,
    [
      ['list', 'GET /receipts', 'BMA', 'receipts.view'],
      ['findOne', 'GET /receipts/:id', 'BMA', 'receipts.view'],
      ['create', 'POST /receipts', 'BA', 'receipts.create'],
      ['allocate', 'POST /receipts/:id/allocate', 'BA', 'receipts.edit'],
      ['void', 'POST /receipts/:id/void', 'BA', 'receipts.delete'],
    ],
  ],
  [
    SettlementPaymentsController,
    [
      ['list', 'GET /settlement-payments', 'BA', 'payroll_disbursements.view'],
      [
        'pay',
        'POST /settlement-payments',
        'BA',
        'payroll_disbursements.create',
      ],
      [
        'reverse',
        'POST /settlement-payments/:id/reverse',
        'BA',
        'payroll_disbursements.delete',
      ],
    ],
  ],
  [
    PerformanceController,
    [
      [
        'leaderboard',
        'GET /performance/leaderboard',
        'BMT',
        'performance.view',
      ],
      ['mine', 'GET /performance/me', 'TR', '@Roles'],
      ['mineOverview', 'GET /performance/me/overview', 'MTR', '@Roles'],
      ['setTarget', 'PUT /performance/targets', 'BMT', 'performance.edit'],
      ['listTeams', 'GET /performance/teams', 'BMT', 'performance.view'],
      [
        'setTeamTarget',
        'PUT /performance/teams/targets',
        'BM',
        'team_targets.edit',
      ],
      ['listRewards', 'GET /performance/rewards', 'BMTR', 'rewards.view'],
      [
        'recipients',
        'GET /performance/rewards/recipients',
        'BM',
        'rewards.create',
      ],
      ['grant', 'POST /performance/rewards', 'BM', 'rewards.create'],
      [
        'withdraw',
        'POST /performance/rewards/:id/withdraw',
        'BM',
        'rewards.delete',
      ],
      ['claim', 'POST /performance/rewards/:id/claim', 'BMTR', '@Roles'],
      [
        'handOver',
        'POST /performance/rewards/:id/hand-over',
        'BM',
        'rewards.approve',
      ],
    ],
  ],
  [
    PoliciesController,
    [
      ['list', 'GET /policies', 'BMTRA', 'open'],
      ['publish', 'POST /policies', 'BM', 'policies.create'],
      ['revise', 'PATCH /policies/:id', 'BM', 'policies.edit'],
      ['acknowledge', 'POST /policies/:id/acknowledge', 'BMTRA', 'open'],
      ['archive', 'POST /policies/:id/archive', 'BM', 'policies.delete'],
      ['pending', 'GET /policies/:id/pending', 'BM', 'policy_records.view'],
      ['changes', 'GET /policies/:id/changes', 'BM', 'policy_records.view'],
    ],
  ],
  [
    PrescreeningController,
    [
      [
        'list',
        'GET /requirements/:requirementId/prescreen-questions',
        'BMTR',
        '@Roles',
      ],
      [
        'create',
        'POST /requirements/:requirementId/prescreen-questions',
        'BM',
        'prescreening.create',
      ],
      [
        'update',
        'PATCH /requirements/:requirementId/prescreen-questions/:id',
        'BM',
        'prescreening.edit',
      ],
      [
        'archive',
        'POST /requirements/:requirementId/prescreen-questions/:id/archive',
        'BM',
        'prescreening.delete',
      ],
    ],
  ],
  [
    RejectionReasonsController,
    [
      ['list', 'GET /rejection-reasons', 'BMTR', 'rejection_reasons.view'],
      [
        'analytics',
        'GET /rejection-reasons/analytics',
        'BMTR',
        'rejection_reasons.view',
      ],
      ['create', 'POST /rejection-reasons', 'B', '@Roles'],
      ['update', 'PATCH /rejection-reasons/:id', 'B', '@Roles'],
      ['archive', 'POST /rejection-reasons/:id/archive', 'B', '@Roles'],
    ],
  ],
  [
    ReplacementCasesController,
    [
      [
        'emailReminder',
        'POST /replacement-cases/:id/email-reminder',
        'BMTR',
        'replacement_reminders.create',
      ],
      [
        'emails',
        'GET /replacement-cases/:id/emails',
        'BMTR',
        'replacement_cases.view',
      ],
      ['list', 'GET /replacement-cases', 'BMTR', 'replacement_cases.view'],
      ['open', 'POST /replacement-cases', 'BMT', 'replacement_cases.create'],
      [
        'link',
        'POST /replacement-cases/:id/link',
        'BMT',
        'replacement_cases.edit',
      ],
      [
        'cancel',
        'POST /replacement-cases/:id/cancel',
        'BMT',
        'replacement_cases.delete',
      ],
    ],
  ],
  [
    StageRequestsController,
    [
      ['list', 'GET /stage-change-requests', 'BMTR', 'stage_requests.view'],
      ['create', 'POST /stage-change-requests', 'MTR', 'stage_requests.create'],
      [
        'approve',
        'POST /stage-change-requests/:id/approve',
        'BMT',
        'stage_requests.approve',
      ],
      [
        'reject',
        'POST /stage-change-requests/:id/reject',
        'BMT',
        'stage_requests.approve',
      ],
      [
        'cancel',
        'POST /stage-change-requests/:id/cancel',
        'MTR',
        'stage_requests.create',
      ],
    ],
  ],
  [
    TimesheetsController,
    [
      ['list', 'GET /timesheets', 'BMA', 'timesheets.view'],
      ['missing', 'GET /timesheets/missing', 'BM', 'timesheets.create'],
      ['get', 'GET /timesheets/:id', 'BMA', 'timesheets.view'],
      ['create', 'POST /timesheets', 'BM', 'timesheets.create'],
      ['saveDays', 'PUT /timesheets/:id/days', 'BM', 'timesheets.edit'],
      ['verify', 'POST /timesheets/:id/verify', 'BM', 'timesheets.approve'],
      ['reopen', 'POST /timesheets/:id/reopen', 'BM', 'timesheets.edit'],
      [
        'reverseApproval',
        'POST /timesheets/:id/reverse-approval',
        'BM',
        'timesheets.approve',
      ],
      [
        'uploadEvidence',
        'POST /timesheets/:id/evidence',
        'BM',
        'timesheets.edit',
      ],
      [
        'downloadEvidence',
        'GET /timesheets/:id/evidence/:evidenceId',
        'BMA',
        'timesheets.view',
      ],
      [
        'approve',
        'POST /timesheets/:id/client-approval',
        'BM',
        'timesheets.approve',
      ],
    ],
  ],
  [
    VendorBroadcastsController,
    [
      ['list', 'GET /vendor-broadcasts', 'BM', 'vendor_broadcasts.view'],
      ['create', 'POST /vendor-broadcasts', 'BM', 'vendor_broadcasts.create'],
      ['findOne', 'GET /vendor-broadcasts/:id', 'BM', 'vendor_broadcasts.view'],
      [
        'recipients',
        'GET /vendor-broadcasts/:id/recipients',
        'BM',
        'vendor_broadcasts.view',
      ],
    ],
  ],
  [
    VendorDocumentRequestsController,
    [
      [
        'list',
        'GET /vendors/:vendorId/document-requests',
        'BMA',
        'vendor_documents.view',
      ],
      [
        'history',
        'GET /vendors/:vendorId/document-requests/history',
        'BMA',
        'vendor_documents.view',
      ],
      [
        'create',
        'POST /vendors/:vendorId/document-requests',
        'BM',
        'vendor_documents.create',
      ],
      [
        'comment',
        'POST /vendors/:vendorId/document-requests/:id/comment',
        'BM',
        'vendor_documents.edit',
      ],
      [
        'requestCorrection',
        'POST /vendors/:vendorId/document-requests/:id/request-correction',
        'BM',
        'vendor_documents.edit',
      ],
      [
        'accept',
        'POST /vendors/:vendorId/document-requests/:id/accept',
        'BM',
        'vendor_documents.approve',
      ],
      [
        'cancel',
        'POST /vendors/:vendorId/document-requests/:id/cancel',
        'BM',
        'vendor_documents.edit',
      ],
      [
        'file',
        'GET /vendors/:vendorId/document-requests/:id/files/:fileId',
        'BMA',
        'vendor_documents.view',
      ],
    ],
  ],
  [
    VendorFilesController,
    [
      ['list', 'GET /vendors/:vendorId/files', 'BMA', 'vendor_documents.view'],
      [
        'upload',
        'POST /vendors/:vendorId/files',
        'BM',
        'vendor_documents.create',
      ],
      [
        'download',
        'GET /vendors/:vendorId/files/:fileId/download',
        'BMA',
        'vendor_documents.view',
      ],
      [
        'archive',
        'POST /vendors/:vendorId/files/:fileId/archive',
        'BM',
        'vendor_documents.delete',
      ],
    ],
  ],
  [
    VendorAllDocumentsController,
    [
      [
        'all',
        'GET /vendors/:vendorId/documents/all',
        'BMA',
        'vendor_documents.view',
      ],
    ],
  ],
  [
    VendorOnboardingController,
    [
      ['list', 'GET /vendor-onboarding', 'BM', 'vendor_onboarding.view'],
      [
        'detail',
        'GET /vendor-onboarding/:vendorId',
        'BM',
        'vendor_onboarding.view',
      ],
      [
        'timeline',
        'GET /vendor-onboarding/:vendorId/timeline',
        'BM',
        'vendor_onboarding.view',
      ],
    ],
  ],
  [
    VendorPayoutsController,
    [
      ['list', 'GET /vendor-payouts', 'BMA', 'vendor_payouts.view'],
      [
        'forecast',
        'GET /vendor-payouts/forecast',
        'BMA',
        'vendor_payouts.view',
      ],
      [
        'ledger',
        'GET /vendor-payouts/:id/ledger',
        'BMA',
        'vendor_payouts.view',
      ],
      [
        'approve',
        'POST /vendor-payouts/:id/approve',
        'BM',
        'vendor_payouts.approve',
      ],
      [
        'revokeApproval',
        'POST /vendor-payouts/:id/revoke-approval',
        'BMA',
        'vendor_payout_holds.edit',
      ],
      [
        'hold',
        'POST /vendor-payouts/:id/hold',
        'BMA',
        'vendor_payout_holds.edit',
      ],
      [
        'release',
        'POST /vendor-payouts/:id/release',
        'BM',
        'vendor_payouts.approve',
      ],
      [
        'recordLiability',
        'POST /vendor-payouts/:id/liabilities',
        'BA',
        'vendor_recoveries.create',
      ],
      [
        'approveLiability',
        'POST /vendor-payouts/liabilities/:id/approve',
        'BM',
        'vendor_recoveries.approve',
      ],
      [
        'rejectLiability',
        'POST /vendor-payouts/liabilities/:id/reject',
        'BM',
        'vendor_recoveries.approve',
      ],
      [
        'recoverLiability',
        'POST /vendor-payouts/liabilities/:id/recover',
        'BA',
        'vendor_recoveries.edit',
      ],
      [
        'netLiability',
        'POST /vendor-payouts/liabilities/:id/net',
        'BA',
        'vendor_recoveries.edit',
      ],
      [
        'adjust',
        'POST /vendor-payouts/:id/adjust',
        'BA',
        'vendor_payouts.edit',
      ],
      [
        'markPaid',
        'POST /vendor-payouts/:id/pay',
        'BA',
        'vendor_payouts.create',
      ],
      [
        'reverse',
        'POST /vendor-payouts/:id/reverse',
        'BA',
        'vendor_payouts.delete',
      ],
      [
        'cancel',
        'POST /vendor-payouts/:id/cancel',
        'BA',
        'vendor_payouts.delete',
      ],
    ],
  ],
  [
    VendorRegistrationController,
    [
      [
        'create',
        'POST /vendor-registration/links',
        'BM',
        'vendor_registration_links.create',
      ],
      [
        'list',
        'GET /vendor-registration/links',
        'BM',
        'vendor_registration_links.view',
      ],
      [
        'revoke',
        'POST /vendor-registration/links/:id/revoke',
        'BM',
        'vendor_registration_links.delete',
      ],
    ],
  ],
  [
    VendorRegistrationPublicPageController,
    [
      [
        'page',
        'GET /vendor-registration/public-page',
        'BM',
        'vendor_registration_links.view',
      ],
      [
        'makeLink',
        'POST /vendor-registration/public-page/link',
        'BM',
        'vendor_registration_links.create',
      ],
    ],
  ],
  [
    VendorStatementController,
    [
      [
        'statement',
        'GET /vendors/:id/statement',
        'BMA',
        'vendor_statement.view',
      ],
      [
        'export',
        'GET /vendors/:id/statement/export',
        'BMA',
        'vendor_statement.export + vendor_statement.view',
      ],
    ],
  ],
  [
    VendorTicketsController,
    [
      ['list', 'GET /vendor-tickets', 'BMA', 'vendor_tickets.view'],
      ['get', 'GET /vendor-tickets/:id', 'BMA', 'vendor_tickets.view'],
      [
        'review',
        'POST /vendor-tickets/:id/review',
        'BMA',
        'vendor_tickets.edit',
      ],
      [
        'resolve',
        'POST /vendor-tickets/:id/resolve',
        'BMA',
        'vendor_tickets.approve',
      ],
      [
        'upload',
        'POST /vendor-tickets/:id/evidence',
        'BMA',
        'vendor_tickets.edit',
      ],
      [
        'evidence',
        'GET /vendor-tickets/:id/evidence/:evidenceId',
        'BMA',
        'vendor_tickets.view',
      ],
    ],
  ],
  [
    VendorVisibilityController,
    [
      [
        'ranking',
        'GET /vendor-visibility/ranking',
        'BM',
        'vendor_visibility.view',
      ],
      [
        'forJob',
        'GET /requirements/:id/vendor-visibility',
        'BM',
        'vendor_visibility.view',
      ],
      [
        'set',
        'PUT /requirements/:id/vendor-visibility',
        'BM',
        'vendor_visibility.edit',
      ],
      [
        'clear',
        'POST /requirements/:id/vendor-visibility/clear',
        'BM',
        'vendor_visibility.edit',
      ],
    ],
  ],
  [
    VendorAgreementTermsController,
    [
      [
        'current',
        'GET /vendor-agreement-terms/current',
        'BM',
        'vendor_agreement_terms.view',
      ],
      ['versions', 'GET /vendor-agreement-terms/versions', 'B', '@Roles'],
      [
        'currentPdf',
        'GET /vendor-agreement-terms/current/pdf',
        'BM',
        'vendor_agreement_terms.view',
      ],
      ['publish', 'POST /vendor-agreement-terms', 'B', '@Roles'],
    ],
  ],
  [
    VendorCoversController,
    [
      ['list', 'GET /vendors/:id/covers', 'BM', 'vendor_covers.view'],
      ['create', 'POST /vendors/:id/covers', 'BM', 'vendor_covers.create'],
      [
        'cancel',
        'POST /vendors/:id/covers/:coverId/cancel',
        'BMR',
        'vendor_covers.delete',
      ],
    ],
  ],
  [
    VendorDraftsController,
    [
      ['create', 'POST /vendors/drafts', 'BM', 'vendors.create'],
      ['list', 'GET /vendors/drafts', 'BM', 'vendors.create'],
      ['resume', 'POST /vendors/drafts/resume', 'BM', 'vendors.create'],
      ['findOne', 'GET /vendors/drafts/:id', 'BM', 'vendors.create'],
      ['save', 'PUT /vendors/drafts/:id', 'BM', 'vendors.create'],
      ['issueLink', 'POST /vendors/drafts/:id/link', 'BM', 'vendors.create'],
      [
        'revokeLink',
        'POST /vendors/drafts/:id/link/revoke',
        'BM',
        'vendors.create',
      ],
      ['discard', 'POST /vendors/drafts/:id/discard', 'BM', 'vendors.create'],
      ['submit', 'POST /vendors/drafts/:id/submit', 'BM', 'vendors.create'],
    ],
  ],
  [
    VendorRecruitersController,
    [
      [
        'counts',
        'GET /vendor-recruiters/counts',
        'BM',
        'vendor_recruiters.view',
      ],
      ['mine', 'GET /vendor-recruiters/mine', 'R', '@Roles'],
      [
        'set',
        'PUT /vendor-recruiters/:vendorId',
        'BM',
        'vendor_recruiters.assign',
      ],
    ],
  ],
  [
    VendorSeatsController,
    [
      ['list', 'GET /vendors/:vendorId/seats', 'BM', 'vendor_logins.view'],
      [
        'events',
        'GET /vendors/:vendorId/seats/events',
        'BM',
        'vendor_logins.view',
      ],
      [
        'resetPassword',
        'POST /vendors/:vendorId/seats/:seatId/password',
        'BM',
        'vendor_logins.edit',
      ],
      [
        'disable',
        'POST /vendors/:vendorId/seats/:seatId/disable',
        'BM',
        'vendor_logins.edit',
      ],
      [
        'enable',
        'POST /vendors/:vendorId/seats/:seatId/enable',
        'BM',
        'vendor_logins.edit',
      ],
    ],
  ],
  [
    WriteOffsController,
    [
      ['list', 'GET /write-offs', 'BMA', 'write_offs.view'],
      ['request', 'POST /write-offs', 'BA', 'write_offs.create'],
      ['approve', 'POST /write-offs/:id/approve', 'BM', 'write_offs.approve'],
      ['reject', 'POST /write-offs/:id/reject', 'BM', 'write_offs.approve'],
      ['cancel', 'POST /write-offs/:id/cancel', 'BA', 'write_offs.create'],
    ],
  ],
];

const LETTER: Record<Role, string> = {
  BOSS: 'B',
  MANAGER: 'M',
  TL: 'T',
  RECRUITER: 'R',
  ACCOUNTS: 'A',
};
const ROUTES = MATRIX.flatMap(([controller, rows]) =>
  rows.map((row) => ({
    controller,
    row,
    name: `${controller.name} ${row[1]}`,
  })),
);
const MOVED = ROUTES.filter(({ row }) => row[3].includes('.'));

const handlerOf = (controller: Controller, name: string) =>
  (controller.prototype as Record<string, object>)[name];

type Override = {
  role: Role | null;
  userId: string | null;
  effect: 'GRANT' | 'DENY';
  module: string;
  action: string;
};

/** Runs the two real guards on the real handler, with the real `PermissionsService` over a fake override table. */
async function allowed(
  controller: Controller,
  handler: string,
  role: Role,
  overrides: Override[] = [],
): Promise<boolean> {
  const user = { id: 'u-1', agencyId: 'a-1', role };
  const context = {
    getHandler: () => handlerOf(controller, handler),
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
  const findMany = vi.fn(
    ({
      where,
    }: {
      where: { agencyId: string; module: string; action: string };
    }) =>
      Promise.resolve(
        overrides.filter(
          (o) =>
            where.agencyId === 'a-1' &&
            o.module === where.module &&
            o.action === where.action,
        ),
      ),
  );
  const permissions = new PermissionsService({
    permissionOverride: { findMany },
  } as never);
  const reflector = new Reflector();
  try {
    return (
      new RolesGuard(reflector).canActivate(context) &&
      (await new PermissionGuard(reflector, permissions).canActivate(context))
    );
  } catch (error) {
    if (error instanceof ForbiddenException) return false;
    throw error;
  }
}

const requiredBy = (controller: Controller, handler: string) =>
  Reflect.getMetadata(PERMISSION_KEY, handlerOf(controller, handler)) as
    RequiredPermission | undefined;

describe('T-2135 role matrix', () => {
  it.each(ROUTES)(
    '$name: every role keeps the access it had',
    async ({ controller, row: [handler, , roles] }) => {
      const passed: Role[] = [];
      for (const role of ROLES)
        if (await allowed(controller, handler, role)) passed.push(role);
      expect(passed.map((r) => LETTER[r]).join('')).toBe(roles);
    },
  );

  it.each(ROUTES)(
    '$name: guarded by what the table says, never by both',
    ({ controller, row: [handler, , , guard] }) => {
      const required = requiredBy(controller, handler);
      const roles: unknown = Reflect.getMetadata(
        ROLES_KEY,
        handlerOf(controller, handler),
      );
      // No class-level roles are left on a moved controller: a route says its own rule.
      expect(Reflect.getMetadata(ROLES_KEY, controller)).toBeUndefined();
      const pairs = required ? [required, ...(required.also ?? [])] : [];
      expect(pairs.map((p) => `${p.module}.${p.action}`).join(' + ')).toBe(
        guard.includes('.') ? guard : '',
      );
      expect(roles !== undefined).toBe(guard === '@Roles');
    },
  );

  it.each(
    MATRIX.map(([controller, rows]) => ({
      name: controller.name,
      controller,
      rows,
    })),
  )('$name: the table lists every route', ({ controller, rows }) => {
    const routes = Object.getOwnPropertyNames(controller.prototype).filter(
      (n) =>
        Reflect.getMetadata(METHOD_METADATA, handlerOf(controller, n)) !==
        undefined,
    );
    expect(rows.map(([handler]) => handler).sort()).toEqual(routes.sort());
  });

  it.each(MOVED)(
    '$name: a role block and a personal block close it, a personal grant gives it back',
    async ({ controller, row: [handler, , roles] }) => {
      const required = requiredBy(controller, handler)!;
      const { module, action } = required;
      for (const role of ROLES.filter(
        (r) => r !== 'BOSS' && roles.includes(LETTER[r]),
      )) {
        const roleBlock: Override = {
          module,
          action,
          role,
          userId: null,
          effect: 'DENY',
        };
        const own = (effect: 'GRANT' | 'DENY'): Override => ({
          module,
          action,
          role: null,
          userId: 'u-1',
          effect,
        });
        expect(await allowed(controller, handler, role, [roleBlock])).toBe(
          false,
        );
        expect(await allowed(controller, handler, role, [own('DENY')])).toBe(
          false,
        );
        expect(
          await allowed(controller, handler, role, [roleBlock, own('GRANT')]),
        ).toBe(true);
      }
    },
  );

  it('a block on raising invoices also closes issuing a draft', async () => {
    const block: Override = {
      module: 'invoices',
      action: 'create',
      role: 'ACCOUNTS',
      userId: null,
      effect: 'DENY',
    };
    expect(
      await allowed(InvoiceDraftsController, 'issue', 'ACCOUNTS', [block]),
    ).toBe(false);
    expect(
      await allowed(InvoiceDraftsController, 'update', 'ACCOUNTS', [block]),
    ).toBe(true);
  });

  it('every new module offers only actions a route enforces, and can never be granted wider than before', () => {
    const used = new Map<string, Set<string>>();
    for (const { row } of MOVED) {
      for (const pair of row[3].split(' + ')) {
        const [module, action] = pair.split('.') as [string, string];
        used.set(module, (used.get(module) ?? new Set()).add(action));
      }
    }
    // Modules of earlier parts that these routes only join; their other actions belong to other controllers.
    const older = [
      'candidates',
      'invoices',
      'vendors',
      'payroll_disbursements',
    ];
    for (const [module, actions] of used) {
      if (!isPermissionModule(module))
        throw new Error(`Unknown module ${module}`);
      if (!older.includes(module))
        expect(permissionActionsOf(module).sort(), module).toEqual(
          [...actions].sort(),
        );
      for (const action of actions) {
        if (!isPermissionAction(action))
          throw new Error(`Unknown action ${action}`);
        expect(
          ROLES.filter((r) => isGrantablePermission(r, module, action)),
          `${module}.${action}`,
        ).toEqual(
          ROLES.filter((r) =>
            defaultPermissionRoles(module, action).includes(r),
          ),
        );
      }
    }
  });
});
