import { ParseEnumPipe } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { NOTIFICATION_KINDS } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { handlersOf, routeOf } from '../clients/route-metadata.helper-spec.js';
import { SetPlatformNotificationEventDto } from './dto/platform-notification-event.dto.js';
import { PlatformNotificationEventsController } from './platform-notification-events.controller.js';
import type { PlatformNotificationEventsService } from './platform-notification-events.service.js';

describe('PlatformNotificationEventsController list', () => {
  it('is GET for the Owner role, wired with the caller only', async () => {
    const info = routeOf(PlatformNotificationEventsController, 'list');
    expect(info.method).toBe('GET');
    expect(info.path).toBe('platform/notification-events');
    expect(info.roles).toEqual(['BOSS']);
    expect(info.args).toHaveLength(1);
    expect(info.args[0]?.kind).toBe('custom');
    const result = { items: [] };
    const list = vi.fn().mockResolvedValue(result);
    const controller = new PlatformNotificationEventsController({
      list,
    } as unknown as PlatformNotificationEventsService);
    const user = { id: 'u-1' } as SessionUser;
    expect(await controller.list(user)).toBe(result);
    expect(list).toHaveBeenCalledWith(user);
  });

  it('serves only list and set', () => {
    expect(handlersOf(PlatformNotificationEventsController).sort()).toEqual([
      'list',
      'set',
    ]);
  });
});

describe('PlatformNotificationEventsController set', () => {
  const info = routeOf(PlatformNotificationEventsController, 'set');

  it('is PUT :kind for the Owner role only', () => {
    expect(info.method).toBe('PUT');
    expect(info.path).toBe('platform/notification-events/:kind');
    expect(info.roles).toEqual(['BOSS']);
  });

  it('wires the caller, an enum pipe over every notification kind and the body DTO', () => {
    expect(info.args[0]?.kind).toBe('custom');
    expect(info.args[1]?.kind).toBe('param');
    expect(info.args[1]?.data).toBe('kind');
    const pipe = info.args[1]?.pipes.find((p) => p instanceof ParseEnumPipe);
    expect(pipe).toBeInstanceOf(ParseEnumPipe);
    expect(info.args[2]?.kind).toBe('body');
    expect(info.args[2]?.type).toBe(SetPlatformNotificationEventDto);
  });

  it('the enum pipe accepts every kind and refuses an unknown one', async () => {
    const pipe = routeOf(PlatformNotificationEventsController, 'set').args[1]
      ?.pipes[0] as ParseEnumPipe;
    for (const kind of NOTIFICATION_KINDS) {
      await expect(pipe.transform(kind, { type: 'param' })).resolves.toBe(kind);
    }
    await expect(pipe.transform('nope', { type: 'param' })).rejects.toThrow();
  });

  it('calls the service with the caller, the kind and the body', async () => {
    const result = { kind: NOTIFICATION_KINDS[0] };
    const set = vi.fn().mockResolvedValue(result);
    const controller = new PlatformNotificationEventsController({
      set,
    } as unknown as PlatformNotificationEventsService);
    const user = { id: 'u-1' } as SessionUser;
    const body = { enabled: false } as SetPlatformNotificationEventDto;
    const out = await controller.set(user, NOTIFICATION_KINDS[0]!, body);
    expect(out).toBe(result);
    expect(set).toHaveBeenCalledWith(user, NOTIFICATION_KINDS[0], body);
  });
});
