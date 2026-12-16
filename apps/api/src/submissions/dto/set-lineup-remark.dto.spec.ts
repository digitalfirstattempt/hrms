import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SetLineupRemarkDto } from './set-lineup-remark.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(SetLineupRemarkDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    messages: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('SetLineupRemarkDto (T-2471)', () => {
  it('trims the remark', async () => {
    const res = await check({ remark: '  joined on time  ' });
    expect(res.messages).toEqual([]);
    expect(res.dto.remark).toBe('joined on time');
  });

  it.each([null, '', '   '])('clears %j to null', async (remark) => {
    const res = await check({ remark });
    expect(res.messages).toEqual([]);
    expect(res.dto.remark).toBeNull();
  });

  it('takes a missing remark as a clear', async () => {
    const res = await check({});
    expect(res.messages).toEqual([]);
    expect(res.dto.remark).toBeUndefined();
  });

  it('takes exactly 500 characters and refuses 501', async () => {
    expect((await check({ remark: 'a'.repeat(500) })).messages).toEqual([]);
    expect((await check({ remark: 'a'.repeat(501) })).messages).toEqual([
      'Keep the remark to 500 characters.',
    ]);
  });

  it('refuses a number (the type sentence is the one the API shows, T-2400)', async () => {
    expect((await check({ remark: 12 })).messages).toContain(
      'Enter the remark as text.',
    );
  });

  it('refuses an unknown field such as an owner', async () => {
    expect((await check({ remark: 'ok', ownerId: 'x' })).messages).toEqual([
      'property ownerId should not exist',
    ]);
  });
});
