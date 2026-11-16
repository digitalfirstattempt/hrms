import { ROLES_KEY } from '../auth/roles.decorator.js';
import { ASSISTANT_ROLES, JOB_DESCRIPTION_ROLES } from '@fa/shared';
import { BadGatewayException } from '@nestjs/common';
import type { Response } from 'express';
import { AssistantController } from './assistant.controller.js';
import type { AssistantService } from './assistant.service.js';
import type { JobDescriptionService } from './job-description.service.js';
import type { SuggestionsService } from './suggestions.service.js';
import type { TeamReportService } from './team-report.service.js';
import type { TeamReportDto } from './dto/team-report.dto.js';
import { TooManyQuestionsException } from './assistant-throttle.js';
import type { AskAssistantDto } from './dto/ask-assistant.dto.js';
import type { DraftJobDescriptionDto } from './dto/draft-job-description.dto.js';

const user = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  name: 'Deepa',
  email: 'd@x.test',
  role: 'MANAGER' as const,
  reportsToId: null,
};
const body = { messages: [{ role: 'user', text: 'hi' }] } as AskAssistantDto;

describe('AssistantController', () => {
  function build(
    ask = vi.fn().mockResolvedValue({ answer: 'Two.', lookups: [] }),
  ) {
    const service = {
      status: vi.fn().mockResolvedValue({ enabled: true, aiOff: false }),
      ask,
    };
    const jobDescriptions = {
      status: vi.fn().mockResolvedValue({ enabled: false }),
      draft: vi.fn().mockResolvedValue({ description: 'A draft.' }),
    };
    const suggestions = {
      get: vi.fn().mockResolvedValue({ day: '2026-11-01', items: ['Do it.'] }),
    };
    const teamReports = {
      write: vi.fn().mockResolvedValue({ report: 'Steady.' }),
    };
    const closed: (() => void)[] = [];
    const res = {
      writableFinished: false,
      on: vi.fn((event: string, fn: () => void) => {
        if (event === 'close') closed.push(fn);
      }),
      setHeader: vi.fn(),
    };
    return {
      service,
      jobDescriptions,
      suggestions,
      teamReports,
      res,
      close: () => closed.forEach((fn) => fn()),
      controller: new AssistantController(
        service as unknown as AssistantService,
        jobDescriptions as unknown as JobDescriptionService,
        suggestions as unknown as SuggestionsService,
        teamReports as unknown as TeamReportService,
      ),
      ask: (c: AssistantController) =>
        c.ask(user, body, res as unknown as Response),
    };
  }

  it('answers status from the service, for the caller\'s agency', async () => {
    const { controller, service } = build();
    await expect(controller.status(user as never)).resolves.toEqual({
      enabled: true,
      aiOff: false,
    });
    expect(service.status).toHaveBeenCalledTimes(1);
  });

  it('asks as the session user, never as anyone the body names', async () => {
    const { controller, service, ask } = build();
    await expect(ask(controller)).resolves.toEqual({
      answer: 'Two.',
      lookups: [],
    });
    expect(service.ask).toHaveBeenCalledWith(
      user,
      body,
      expect.any(Date),
      expect.any(AbortSignal),
    );
  });

  it('stops the question when the browser goes away before the answer is sent', async () => {
    const { controller, service, res, close, ask } = build();
    await ask(controller);
    const signal = service.ask.mock.calls[0]?.[3] as AbortSignal;
    expect(res.on).toHaveBeenCalledWith('close', expect.any(Function));
    expect(signal.aborted).toBe(false);
    close();
    expect(signal.aborted).toBe(true);
  });

  it('does not abort when the connection closes after the answer went out', async () => {
    const { controller, service, res, close, ask } = build();
    await ask(controller);
    res.writableFinished = true;
    close();
    const signal = service.ask.mock.calls[0]?.[3] as AbortSignal;
    expect(signal.aborted).toBe(false);
  });

  it('tells a person over the limit how long to wait, in Retry-After', async () => {
    const { controller, res, ask } = build(
      vi
        .fn()
        .mockRejectedValue(new TooManyQuestionsException('Slow down.', 240)),
    );
    await expect(ask(controller)).rejects.toBeInstanceOf(
      TooManyQuestionsException,
    );
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '240');
  });

  it('sets no Retry-After on any other failure', async () => {
    const { controller, res, ask } = build(
      vi.fn().mockRejectedValue(new BadGatewayException('x')),
    );
    await expect(ask(controller)).rejects.toBeInstanceOf(BadGatewayException);
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('is limited to the roles of the AI assistant module', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AssistantController)).toEqual([
      ...ASSISTANT_ROLES,
    ]);
  });

  describe('job description draft (T-801)', () => {
    const details = { title: 'Support executive' } as DraftJobDescriptionDto;

    it('answers its own status from the writer, open to the roles that may draft', async () => {
      const { controller, jobDescriptions } = build();
      await expect(controller.jobDescriptionStatus(user)).resolves.toEqual({
        enabled: false,
      });
      expect(jobDescriptions.status).toHaveBeenCalledTimes(1);
      expect(
        Reflect.getMetadata(
          ROLES_KEY,
          AssistantController.prototype.jobDescriptionStatus,
        ),
      ).toEqual([...JOB_DESCRIPTION_ROLES]);
    });

    it('drafts as the session user with a signal that follows the browser', async () => {
      const { controller, jobDescriptions, res, close } = build();
      await expect(
        controller.draftJobDescription(
          user,
          details,
          res as unknown as Response,
        ),
      ).resolves.toEqual({ description: 'A draft.' });
      expect(jobDescriptions.draft).toHaveBeenCalledWith(
        user,
        details,
        expect.any(AbortSignal),
      );
      const signal = jobDescriptions.draft.mock.calls[0]?.[2] as AbortSignal;
      expect(signal.aborted).toBe(false);
      close();
      expect(signal.aborted).toBe(true);
    });

    it('sets Retry-After for a person over the limit', async () => {
      const { controller, jobDescriptions, res } = build();
      jobDescriptions.draft.mockRejectedValue(
        new TooManyQuestionsException('Slow down.', 60),
      );
      await expect(
        controller.draftJobDescription(
          user,
          details,
          res as unknown as Response,
        ),
      ).rejects.toBeInstanceOf(TooManyQuestionsException);
      expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '60');
    });

    it('is limited to the roles that may draft, not the assistant roles', () => {
      expect(
        Reflect.getMetadata(
          ROLES_KEY,
          AssistantController.prototype.draftJobDescription,
        ),
      ).toEqual([...JOB_DESCRIPTION_ROLES]);
    });
  });

  describe('suggestions and team report (T-810)', () => {
    const period = { period: 'WEEK' } as TeamReportDto;

    it('serves suggestions as the session user with a signal that follows the browser', async () => {
      const { controller, suggestions, res, close } = build();
      await expect(
        controller.todaysSuggestions(user, res as unknown as Response),
      ).resolves.toEqual({ day: '2026-11-01', items: ['Do it.'] });
      expect(suggestions.get).toHaveBeenCalledWith(
        user,
        expect.any(Date),
        expect.any(AbortSignal),
      );
      const signal = suggestions.get.mock.calls[0]?.[2] as AbortSignal;
      close();
      expect(signal.aborted).toBe(true);
    });

    it('writes the report as the session user, for the window the body names', async () => {
      const { controller, teamReports, res } = build();
      await expect(
        controller.teamReport(user, period, res as unknown as Response),
      ).resolves.toEqual({ report: 'Steady.' });
      expect(teamReports.write).toHaveBeenCalledWith(
        user,
        period,
        expect.any(Date),
        expect.any(AbortSignal),
      );
    });

    it('sets Retry-After on both routes for a person over the limit', async () => {
      const { controller, suggestions, teamReports, res } = build();
      suggestions.get.mockRejectedValue(
        new TooManyQuestionsException('Slow down.', 30),
      );
      teamReports.write.mockRejectedValue(
        new TooManyQuestionsException('Slow down.', 45),
      );
      await expect(
        controller.todaysSuggestions(user, res as unknown as Response),
      ).rejects.toBeInstanceOf(TooManyQuestionsException);
      expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '30');
      await expect(
        controller.teamReport(user, period, res as unknown as Response),
      ).rejects.toBeInstanceOf(TooManyQuestionsException);
      expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '45');
    });

    it('stays on the assistant roles: Owner, Manager and Team Lead', () => {
      for (const route of ['todaysSuggestions', 'teamReport'] as const) {
        expect(
          Reflect.getMetadata(ROLES_KEY, AssistantController.prototype[route]),
        ).toBeUndefined();
      }
      expect(Reflect.getMetadata(ROLES_KEY, AssistantController)).toEqual([
        'BOSS',
        'MANAGER',
        'TL',
      ]);
    });
  });
});
