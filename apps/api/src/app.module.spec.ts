import { MODULE_METADATA } from '@nestjs/common/constants';
import { AppModule } from './app.module.js';
import { AssistantModule } from './assistant/assistant.module.js';
import { RequestedWithMiddleware } from './common/requested-with.middleware.js';

describe('AppModule', () => {
  it('includes the AI assistant', () => {
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule);
    expect(imports).toContain(AssistantModule);
  });

  it('puts the X-Requested-With check in front of every route, the assistant included', () => {
    const forRoutes = vi.fn();
    const apply = vi.fn().mockReturnValue({ forRoutes });
    new AppModule().configure({ apply } as never);
    expect(apply).toHaveBeenCalledWith(RequestedWithMiddleware);
    expect(forRoutes).toHaveBeenCalledWith('*splat');
  });
});
