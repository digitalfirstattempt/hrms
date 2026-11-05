import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CellError,
  wholeNumber,
} from '../candidate-import/candidate-import-row.js';
import { CreateClientDto } from '../clients/dto/create-client.dto.js';
import { CreateRequirementDto } from '../requirements/dto/create-requirement.dto.js';

export type ClientCells = Record<
  | 'externalId'
  | 'name'
  | 'status'
  | 'industry'
  | 'gstin'
  | 'address'
  | 'city'
  | 'state',
  string
>;

export type RequirementCells = Record<
  | 'externalId'
  | 'clientExternalId'
  | 'title'
  | 'openings'
  | 'status'
  | 'priority'
  | 'location'
  | 'description',
  string
>;

export type Converted<T> = { dto: T } | { reason: string };

/** `On hold` and `on-hold` as `ON_HOLD`, the way the enums are written; empty = not given. */
function enumText(text: string): string | undefined {
  return text === '' ? undefined : text.toUpperCase().replace(/[\s-]+/g, '_');
}

/** Fields with no value are left out, so the DTO's own defaults apply. */
function present(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );
}

/** The first problem a DTO finds in one row, as the sentence for the report. */
async function checked<T extends object>(
  type: new () => T,
  data: Record<string, unknown>,
): Promise<Converted<T>> {
  const dto = plainToInstance(type, present(data));
  const [first] = await validate(dto);
  if (!first) return { dto };
  return {
    reason:
      Object.values(first.constraints ?? {})[0] ??
      'This row has a value that is not valid.',
  };
}

/** One client row through the same `CreateClientDto` rules as `POST /clients` (T-870, D-343). */
export function convertClientRow(
  cells: ClientCells,
): Promise<Converted<CreateClientDto>> {
  return checked(CreateClientDto, {
    name: cells.name,
    status: enumText(cells.status),
    industry: cells.industry,
    gstin: cells.gstin,
    address: cells.address,
    city: cells.city,
    state: cells.state,
  });
}

/**
 * One job row through the same `CreateRequirementDto` rules as `POST /requirements`. `clientId` is the client the
 * row's old-system id resolved to; openings default to 1 when the file has none.
 */
export async function convertRequirementRow(
  cells: RequirementCells,
  clientId: string,
): Promise<Converted<CreateRequirementDto>> {
  let openings: number | undefined;
  try {
    openings = wholeNumber(
      cells.openings,
      'Enter the openings as a whole number.',
    );
  } catch (error) {
    if (error instanceof CellError) return { reason: error.message };
    throw error;
  }
  return checked(CreateRequirementDto, {
    clientId,
    title: cells.title,
    openings: openings ?? 1,
    status: enumText(cells.status),
    priority: enumText(cells.priority),
    location: cells.location,
    description: cells.description,
  });
}
