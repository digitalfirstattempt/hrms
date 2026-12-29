import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CustomFieldsController } from './custom-fields.controller.js';
import { CreateCustomFieldDto } from './dto/create-custom-field.dto.js';
import { ListCustomFieldsQuery } from './dto/list-custom-fields.query.js';
import { ReorderCustomFieldsDto } from './dto/reorder-custom-fields.dto.js';
import { UpdateCustomFieldDto } from './dto/update-custom-field.dto.js';

const USER = { id: 'o1', role: 'BOSS', agencyId: 'ag-1' } as never;
const ID = '5b0e4d0a-1c0a-4a52-9d50-0f0f0f0f0f0f';

function setup() {
  const service = {
    list: vi.fn().mockResolvedValue('page'),
    create: vi.fn().mockResolvedValue('created'),
    update: vi.fn().mockResolvedValue('updated'),
    archive: vi.fn().mockResolvedValue('archived'),
    restore: vi.fn().mockResolvedValue('restored'),
    reorder: vi.fn().mockResolvedValue('reordered'),
  };
  return { service, controller: new CustomFieldsController(service as never) };
}

const rolesOf = (method: keyof CustomFieldsController): string[] =>
  Reflect.getMetadata(
    'roles',
    CustomFieldsController.prototype[method] as object,
  ) as string[];

describe('CustomFieldsController', () => {
  it('passes the entity of the query to the service', async () => {
    const { service, controller } = setup();
    const query = { entity: 'VENDOR', page: 1, pageSize: 5 } as never;
    await controller.list(USER, query);
    expect(service.list).toHaveBeenCalledWith(USER, 'VENDOR', query);
  });

  it('delegates every write', async () => {
    const { service, controller } = setup();
    const body = { entity: 'CLIENT', label: 'A', type: 'TEXT' } as never;
    await controller.create(USER, body);
    expect(service.create).toHaveBeenCalledWith(USER, body);
    await controller.update(USER, ID, { hint: 'x' });
    expect(service.update).toHaveBeenCalledWith(USER, ID, { hint: 'x' });
    await controller.archive(USER, ID);
    expect(service.archive).toHaveBeenCalledWith(USER, ID);
    await controller.restore(USER, ID);
    expect(service.restore).toHaveBeenCalledWith(USER, ID);
    await controller.reorder(USER, { entity: 'CLIENT', ids: [ID] });
    expect(service.reorder).toHaveBeenCalledWith(USER, 'CLIENT', [ID]);
  });

  it('lets only the Owner write, and the staff roles read', () => {
    for (const m of [
      'create',
      'reorder',
      'update',
      'archive',
      'restore',
    ] as const)
      expect(rolesOf(m)).toEqual(['BOSS']);
    expect(
      Reflect.getMetadata('roles', CustomFieldsController) as string[],
    ).toEqual(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS']);
  });
});

async function errorsOf(cls: new () => object, plain: object) {
  const errors = await validate(plainToInstance(cls, plain) as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((e) => e.property).sort();
}

describe('custom field DTOs', () => {
  it('create needs a known entity and type, and a name', async () => {
    expect(
      await errorsOf(CreateCustomFieldDto, {
        entity: 'CLIENT',
        label: 'Region',
        type: 'MULTISELECT',
        options: ['A'],
        required: true,
      }),
    ).toEqual([]);
    expect(
      await errorsOf(CreateCustomFieldDto, {
        entity: 'EMPLOYEE',
        label: '',
        type: 'JSON',
      }),
    ).toEqual(['entity', 'label', 'type']);
  });

  it('create refuses a required that is not yes or no, and hidden BOSS', async () => {
    expect(
      await errorsOf(CreateCustomFieldDto, {
        entity: 'CLIENT',
        label: 'A',
        type: 'TEXT',
        required: 'yes',
        hiddenFromRoles: ['BOSS'],
      }),
    ).toEqual(['hiddenFromRoles', 'required']);
  });

  it('every new type is accepted', async () => {
    for (const type of ['TEXTAREA', 'MULTISELECT', 'URL', 'EMAIL', 'PHONE'])
      expect(
        await errorsOf(CreateCustomFieldDto, {
          entity: 'CANDIDATE',
          label: 'A',
          type,
        }),
      ).toEqual([]);
  });

  it('update refuses a type or an entity change', async () => {
    expect(await errorsOf(UpdateCustomFieldDto, { label: 'B' })).toEqual([]);
    expect(
      await errorsOf(UpdateCustomFieldDto, { type: 'TEXT', entity: 'CLIENT' }),
    ).toEqual(['entity', 'type']);
  });

  it('list query needs an entity', async () => {
    expect(await errorsOf(ListCustomFieldsQuery, { entity: 'VENDOR' })).toEqual(
      [],
    );
    expect(await errorsOf(ListCustomFieldsQuery, {})).toEqual(['entity']);
  });

  it('reorder needs unique uuids, at most 30', async () => {
    expect(
      await errorsOf(ReorderCustomFieldsDto, { entity: 'CLIENT', ids: [ID] }),
    ).toEqual([]);
    expect(
      await errorsOf(ReorderCustomFieldsDto, {
        entity: 'CLIENT',
        ids: [ID, ID],
      }),
    ).toEqual(['ids']);
    expect(
      await errorsOf(ReorderCustomFieldsDto, { entity: 'CLIENT', ids: ['x'] }),
    ).toEqual(['ids']);
    expect(
      await errorsOf(ReorderCustomFieldsDto, {
        entity: 'CLIENT',
        ids: Array.from(
          { length: 31 },
          (_, i) =>
            `5b0e4d0a-1c0a-4a52-9d50-0f0f0f0f00${String(i).padStart(2, '0')}`,
        ),
      }),
    ).toEqual(['ids']);
  });
});
