import { ROLES_KEY } from '../auth/roles.decorator.js';
import { ASSISTANT_ROLES } from '@fa/shared';
import { BadGatewayException } from '@nestjs/common';
import type { Response } from 'express';
import { AssistantController } from './assistant.controller.js';
import type { AssistantService } from './assistant.service.js';
import { TooManyQuestionsException } from './assistant-throttle.js';
import type { AskAssistantDto } from './dto/ask-assistant.dto.js';

const user = {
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
      status: vi.fn().mockReturnValue({ enabled: true }),
      ask,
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
      res,
      close: () => closed.forEach((fn) => fn()),
      controller: new AssistantController(
        service as unknown as AssistantService,
      ),
      ask: (c: AssistantController) =>
        c.ask(user, body, res as unknown as Response),
    };
  }

  it('answers status from the service', () => {
    const { controller, service } = build();
    expect(controller.status()).toEqual({ enabled: true });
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
});
