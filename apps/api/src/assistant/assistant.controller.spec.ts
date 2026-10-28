import { ROLES_KEY } from '../auth/roles.decorator.js';
import { ASSISTANT_ROLES } from '@fa/shared';
import { AssistantController } from './assistant.controller.js';
import type { AssistantService } from './assistant.service.js';
import type { AskAssistantDto } from './dto/ask-assistant.dto.js';

const user = {
  id: 'u1',
  name: 'Deepa',
  email: 'd@x.test',
  role: 'MANAGER' as const,
  reportsToId: null,
};

describe('AssistantController', () => {
  function build() {
    const service = {
      status: vi.fn().mockReturnValue({ enabled: true }),
      ask: vi.fn().mockResolvedValue({ answer: 'Two.', lookups: [] }),
    };
    return {
      service,
      controller: new AssistantController(
        service as unknown as AssistantService,
      ),
    };
  }

  it('answers status from the service', () => {
    const { controller, service } = build();
    expect(controller.status()).toEqual({ enabled: true });
    expect(service.status).toHaveBeenCalledTimes(1);
  });

  it('asks as the session user, never as anyone the body names', async () => {
    const { controller, service } = build();
    const body = {
      messages: [{ role: 'user', text: 'hi' }],
    } as AskAssistantDto;
    await expect(controller.ask(user, body)).resolves.toEqual({
      answer: 'Two.',
      lookups: [],
    });
    expect(service.ask).toHaveBeenCalledWith(user, body);
  });

  it('is limited to the roles of the AI assistant module', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AssistantController)).toEqual([
      ...ASSISTANT_ROLES,
    ]);
  });
});
