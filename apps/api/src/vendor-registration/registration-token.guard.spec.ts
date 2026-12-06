import { type ExecutionContext, NotFoundException } from '@nestjs/common';
import {
  LINK_NOT_AVAILABLE,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import {
  OpenAgencyPageGuard,
  OpenRegistrationLinkGuard,
} from './registration-token.guard.js';
import type { VendorRegistrationPublicService } from './vendor-registration-public.service.js';

const contextOf = (params: Record<string, unknown>) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ params }) }),
  }) as unknown as ExecutionContext;

function setup() {
  const service = {
    open: vi.fn(),
    openAgency: vi.fn(),
  };
  const asService = service as unknown as VendorRegistrationPublicService;
  return {
    service,
    link: new OpenRegistrationLinkGuard(asService),
    page: new OpenAgencyPageGuard(asService),
  };
}

describe('registration token guards (T-2090, D-2200)', () => {
  const token = newOnboardingToken();

  it.each([
    ['no token parameter', {}],
    ['a string that is not shaped like a token', { token: 'abc' }],
    ['an empty string', { token: '' }],
    ['a number', { token: 12345 }],
    ['an array', { token: [token] }],
  ])('gives the one 404 for %s, without a database call', async (_, params) => {
    const { service, link, page } = setup();
    for (const guard of [link, page]) {
      const error = await guard
        .canActivate(contextOf(params))
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe(LINK_NOT_AVAILABLE);
    }
    expect(service.open).not.toHaveBeenCalled();
    expect(service.openAgency).not.toHaveBeenCalled();
  });

  it('OpenRegistrationLinkGuard lets an open link through with the exact token', async () => {
    const { service, link } = setup();
    service.open.mockResolvedValue({ id: 'link-1' });
    await expect(link.canActivate(contextOf({ token }))).resolves.toBe(true);
    expect(service.open).toHaveBeenCalledTimes(1);
    expect(service.open).toHaveBeenCalledWith(token);
    expect(service.openAgency).not.toHaveBeenCalled();
  });

  it('OpenRegistrationLinkGuard propagates the service 404 for a closed link', async () => {
    const { service, link } = setup();
    const refusal = new NotFoundException(LINK_NOT_AVAILABLE);
    service.open.mockRejectedValue(refusal);
    await expect(link.canActivate(contextOf({ token }))).rejects.toBe(refusal);
  });

  it('OpenAgencyPageGuard asks openAgency, not open', async () => {
    const { service, page } = setup();
    service.openAgency.mockResolvedValue({ agencyId: 'a1' });
    await expect(page.canActivate(contextOf({ token }))).resolves.toBe(true);
    expect(service.openAgency).toHaveBeenCalledWith(token);
    expect(service.open).not.toHaveBeenCalled();
  });

  it('OpenAgencyPageGuard propagates the 404 of a closed page', async () => {
    const { service, page } = setup();
    const refusal = new NotFoundException(LINK_NOT_AVAILABLE);
    service.openAgency.mockRejectedValue(refusal);
    await expect(page.canActivate(contextOf({ token }))).rejects.toBe(refusal);
  });
});
