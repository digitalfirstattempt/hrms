import 'reflect-metadata';
import { PipelineConfigController } from './pipeline-config.controller.js';

const USER = { id: 'o1', role: 'BOSS', agencyId: 'ag-1' } as never;
const ID = '5b0e4d0a-1c0a-4a52-9d50-0f0f0f0f0f0f';

function setup() {
  const config = {
    get: vi.fn().mockResolvedValue('rules'),
    update: vi.fn().mockResolvedValue('saved'),
  };
  const customStages = {
    list: vi.fn().mockResolvedValue('list'),
    create: vi.fn().mockResolvedValue('created'),
    rename: vi.fn().mockResolvedValue('renamed'),
    reorder: vi.fn().mockResolvedValue('reordered'),
    archive: vi.fn().mockResolvedValue('archived'),
  };
  return {
    config,
    customStages,
    controller: new PipelineConfigController(
      config as never,
      customStages as never,
    ),
  };
}

const rolesOf = (method: keyof PipelineConfigController): string[] =>
  Reflect.getMetadata(
    'roles',
    PipelineConfigController.prototype[method] as object,
  ) as string[];

const pathOf = (method: keyof PipelineConfigController): string =>
  Reflect.getMetadata(
    'path',
    PipelineConfigController.prototype[method] as object,
  ) as string;

describe('PipelineConfigController custom stages (T-2456)', () => {
  it('delegates every custom stage call with the session user', async () => {
    const { customStages, controller } = setup();
    expect(await controller.listCustomStages(USER)).toBe('list');
    expect(customStages.list).toHaveBeenCalledWith(USER);
    const body = { kind: 'SCREENING', label: 'L1' } as never;
    expect(await controller.createCustomStage(USER, body)).toBe('created');
    expect(customStages.create).toHaveBeenCalledWith(USER, body);
    await controller.renameCustomStage(USER, ID, { label: 'L2' });
    expect(customStages.rename).toHaveBeenCalledWith(USER, ID, {
      label: 'L2',
    });
    await controller.reorderCustomStages(USER, {
      kind: 'SCREENING',
      ids: [ID],
    });
    expect(customStages.reorder).toHaveBeenCalledWith(USER, 'SCREENING', [ID]);
    await controller.archiveCustomStage(USER, ID);
    expect(customStages.archive).toHaveBeenCalledWith(USER, ID);
  });

  it('lets only the Owner write, and every staff role read', () => {
    for (const m of [
      'createCustomStage',
      'reorderCustomStages',
      'renameCustomStage',
      'archiveCustomStage',
      'update',
    ] as const)
      expect(rolesOf(m)).toEqual(['BOSS']);
    // The list has no own roles, so the controller's (the same as GET /pipeline-config) apply.
    expect(rolesOf('listCustomStages')).toBeUndefined();
    expect(rolesOf('get')).toBeUndefined();
    expect(
      Reflect.getMetadata('roles', PipelineConfigController) as string[],
    ).toEqual(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS']);
  });

  it('declares the custom stage routes before PUT /:stage', () => {
    const names = Object.getOwnPropertyNames(
      PipelineConfigController.prototype,
    );
    expect(pathOf('listCustomStages')).toBe('custom-stages');
    expect(pathOf('reorderCustomStages')).toBe('custom-stages/reorder');
    expect(pathOf('archiveCustomStage')).toBe('custom-stages/:id/archive');
    for (const m of [
      'listCustomStages',
      'createCustomStage',
      'reorderCustomStages',
      'renameCustomStage',
      'archiveCustomStage',
    ])
      expect(names.indexOf(m)).toBeLessThan(names.indexOf('update'));
  });
});
