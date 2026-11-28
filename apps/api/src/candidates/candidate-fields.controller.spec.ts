import { CandidateFieldsController } from './candidate-fields.controller.js';

const USER = {
  id: 'o1',
  role: 'BOSS' as const,
  agencyId: 'ag-1',
} as never;

function setup() {
  const service = {
    list: vi.fn().mockResolvedValue('page'),
    create: vi.fn().mockResolvedValue('created'),
    update: vi.fn().mockResolvedValue('updated'),
    archive: vi.fn().mockResolvedValue('archived'),
  };
  return {
    service,
    controller: new CandidateFieldsController(service as never),
  };
}

describe('CandidateFieldsController (alias of /custom-fields, T-2419)', () => {
  it('lists with entity CANDIDATE', async () => {
    const { service, controller } = setup();
    const query = { page: 2, pageSize: 10 } as never;
    expect(await controller.list(USER, query)).toBe('page');
    expect(service.list).toHaveBeenCalledWith(USER, 'CANDIDATE', query);
  });

  it('creates with entity CANDIDATE, whatever the body says', async () => {
    const { service, controller } = setup();
    await controller.create(USER, {
      label: 'Shift',
      type: 'TEXT',
      entity: 'CLIENT',
    } as never);
    expect(service.create).toHaveBeenCalledWith(USER, {
      label: 'Shift',
      type: 'TEXT',
      entity: 'CANDIDATE',
    });
  });

  it('delegates update and archive by id', async () => {
    const { service, controller } = setup();
    const id = '5b0e4d0a-1c0a-4a52-9d50-0f0f0f0f0f0f';
    expect(await controller.update(USER, id, { hint: 'x' })).toBe('updated');
    expect(service.update).toHaveBeenCalledWith(USER, id, { hint: 'x' });
    expect(await controller.archive(USER, id)).toBe('archived');
    expect(service.archive).toHaveBeenCalledWith(USER, id);
  });
});
