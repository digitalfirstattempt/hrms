import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import type { JoiningConfirmationService } from '../mail/joining-confirmation.service.js';
import { MailSendError, type MailService } from '../mail/mail.service.js';
import { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StageRequestsController } from '../stage-requests/stage-requests.controller.js';
import type { StageRequestsService } from '../stage-requests/stage-requests.service.js';
import type { ClientTrackerExportService } from './client-tracker-export.service.js';
import type { ClientTrackerOptionsService } from './client-tracker-options.service.js';
import { SubmissionsController } from './submissions.controller.js';
import type { SubmissionsService } from './submissions.service.js';
import type { MoveSubmissionDto } from './dto/move-submission.dto.js';

const ID = '33333333-3333-4333-8333-333333333333';
const REQ = '44444444-4444-4444-8444-444444444444';
const user = {
  id: 'u1',
  agencyId: '00000000-0000-4000-8000-000000000001',
} as SessionUser;

function deps() {
  const webhooks = {
    emit: vi.fn().mockResolvedValue(undefined),
  } as unknown as WebhookDeliveryService;
  const joiningMail = { send: vi.fn().mockResolvedValue(undefined) };
  const selectedMail = { send: vi.fn().mockResolvedValue(undefined) };
  return { webhooks, joiningMail, selectedMail };
}

function submissions(stage: string, d = deps()) {
  const moved = { id: ID, stage };
  const service = {
    move: vi.fn().mockResolvedValue(moved),
  } as unknown as SubmissionsService;
  const ctrl = new SubmissionsController(
    service,
    d.webhooks,
    d.joiningMail as unknown as JoiningConfirmationService,
    d.selectedMail as unknown as SelectedConfirmationService,
    {} as ClientTrackerOptionsService,
    {} as ClientTrackerExportService,
  );
  return { ctrl, moved, ...d };
}

function requests(toStage: string, d = deps()) {
  const decided = { id: REQ, toStage, submission: { id: ID } };
  const service = {
    decide: vi.fn().mockResolvedValue(decided),
  } as unknown as StageRequestsService;
  const ctrl = new StageRequestsController(
    service,
    d.webhooks,
    d.joiningMail as unknown as JoiningConfirmationService,
    d.selectedMail as unknown as SelectedConfirmationService,
  );
  return { ctrl, decided, ...d };
}

const body = (stage: string) => ({ stage }) as MoveSubmissionDto;

/** The real service over a mail transport that refuses, and a stage log with one move into Selected. */
function refusingSelectedMail() {
  const prisma = {
    submissionStageChange: {
      findFirst: vi.fn().mockResolvedValue({
        fromStage: 'INTERVIEW_COMPLETED',
        toStage: 'SELECTED',
      }),
      count: vi.fn().mockResolvedValue(1),
    },
    submission: {
      findUnique: vi.fn().mockResolvedValue({
        owner: { email: 'rec@x.test', reportsTo: null },
        candidate: { name: 'Deepa', vendor: null },
        requirement: {
          assignments: [],
          covers: [],
          title: 'Dev',
          client: {
            name: 'Acme',
            manager: { email: 'mgr@x.test', archivedAt: null },
          },
        },
      }),
    },
  } as unknown as PrismaService;
  const send = vi.fn().mockRejectedValue(new MailSendError('SMTP said no'));
  const mail = { isSetUp: () => true, send } as unknown as MailService;
  return { service: new SelectedConfirmationService(prisma, mail), send };
}

afterEach(() => vi.restoreAllMocks());

describe('SubmissionsController.move: Selected email (T-2364)', () => {
  it('sends the Selected email once on a move to Selected, and not the joining one', async () => {
    const { ctrl, selectedMail, joiningMail } = submissions('SELECTED');
    await ctrl.move(user, ID, body('SELECTED'));
    expect(selectedMail.send).toHaveBeenCalledTimes(1);
    expect(selectedMail.send).toHaveBeenCalledWith(ID);
    expect(joiningMail.send).not.toHaveBeenCalled();
  });

  it.each([
    'INTERESTED',
    'CV_SUBMITTED',
    'SCREENING',
    'INTERVIEW_SCHEDULED',
    'INTERVIEW_COMPLETED',
    'JOINED',
    'DROPPED',
  ])('sends no Selected email on a move to %s', async (stage) => {
    const { ctrl, selectedMail } = submissions(stage);
    await ctrl.move(user, ID, body(stage));
    expect(selectedMail.send).not.toHaveBeenCalled();
  });

  it('still returns the moved submission when the send is refused', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const real = refusingSelectedMail();
    const d = deps();
    const { ctrl, moved } = submissions('SELECTED', {
      ...d,
      selectedMail: real.service as unknown as typeof d.selectedMail,
    });
    await expect(ctrl.move(user, ID, body('SELECTED'))).resolves.toBe(moved);
    expect(real.send).toHaveBeenCalledTimes(1);
  });
});

describe('StageRequestsController.approve: Selected email (T-2364)', () => {
  it('sends the Selected email once when an approved request moves to Selected', async () => {
    const { ctrl, selectedMail, joiningMail } = requests('SELECTED');
    await ctrl.approve(user, REQ, {});
    expect(selectedMail.send).toHaveBeenCalledTimes(1);
    expect(selectedMail.send).toHaveBeenCalledWith(ID);
    expect(joiningMail.send).not.toHaveBeenCalled();
  });

  it.each(['INTERVIEW_COMPLETED', 'JOINED', 'DROPPED'])(
    'sends no Selected email when the request moves to %s',
    async (toStage) => {
      const { ctrl, selectedMail } = requests(toStage);
      await ctrl.approve(user, REQ, {});
      expect(selectedMail.send).not.toHaveBeenCalled();
    },
  );

  it('sends nothing on a reject', async () => {
    const d = deps();
    const service = {
      decide: vi.fn().mockResolvedValue({
        id: REQ,
        toStage: 'SELECTED',
        submission: { id: ID },
      }),
    } as unknown as StageRequestsService;
    const ctrl = new StageRequestsController(
      service,
      d.webhooks,
      d.joiningMail as unknown as JoiningConfirmationService,
      d.selectedMail as unknown as SelectedConfirmationService,
    );
    await ctrl.reject(user, REQ, { note: 'Deepa' });
    expect(d.selectedMail.send).not.toHaveBeenCalled();
  });

  it('still returns the decided request when the send is refused', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const real = refusingSelectedMail();
    const d = deps();
    const { ctrl, decided } = requests('SELECTED', {
      ...d,
      selectedMail: real.service as unknown as typeof d.selectedMail,
    });
    await expect(ctrl.approve(user, REQ, {})).resolves.toBe(decided);
    expect(real.send).toHaveBeenCalledTimes(1);
  });
});
