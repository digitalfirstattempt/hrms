import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SetNotificationEventDto } from './notification-event.dto.js';

async function ccProblems(ccEmails: unknown) {
  const dto = plainToInstance(SetNotificationEventDto, {
    inApp: true,
    email: true,
    recipientRoles: [],
    recipientUserIds: [],
    ccEmails,
    reminderAfterHours: null,
  });
  const errors = await validate(dto, { whitelist: true });
  const cc = errors.find((e) => e.property === 'ccEmails');
  return { dto, problems: Object.values(cc?.constraints ?? {}) };
}

/**
 * The PUT sends the whole CC list, stored addresses too, so the DTO keeps class-validator's shape check and the
 * service applies the stricter shared rule only to new addresses (T-2441a, D-22441a; `newCcEmailsValid`).
 */
describe('SetNotificationEventDto ccEmails (T-2441a)', () => {
  it('stores addresses trimmed and lower-case', async () => {
    const { dto, problems } = await ccProblems([' Deepa@Example.test ']);
    expect(problems).toEqual([]);
    expect(dto.ccEmails).toEqual(['deepa@example.test']);
  });

  it('lets a stored older address through to the service (non-ASCII letter)', async () => {
    expect((await ccProblems(['dëepa@example.test'])).problems).toEqual([]);
  });

  it('refuses text that is not an address at all', async () => {
    expect((await ccProblems(['deepa'])).problems).toEqual([
      'Enter valid email addresses to copy.',
    ]);
  });

  it('accepts an empty list and refuses a missing one', async () => {
    expect((await ccProblems([])).problems).toEqual([]);
    expect((await ccProblems(undefined)).problems).toContain(
      'Enter the addresses to copy.',
    );
  });
});
