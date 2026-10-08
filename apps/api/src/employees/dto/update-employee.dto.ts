import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateEmployeeDto } from './create-employee.dto.js';

/**
 * Every create field except the password, all optional: a missing field is left unchanged.
 * `skipNullProperties: false` makes `null` fail validation on required columns (name, role, …);
 * the nullable ones (`reportsToId`, `joiningDate`, `department`, `designation`) accept `null` to clear.
 * Moving someone to another manager is `{ reportsToId }`.
 */
export class UpdateEmployeeDto extends PartialType(
  OmitType(CreateEmployeeDto, ['password'] as const),
  { skipNullProperties: false },
) {}
