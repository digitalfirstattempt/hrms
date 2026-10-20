import { PartialType } from '@nestjs/swagger';
import { CreateShiftDto } from './create-shift.dto.js';

/** `PATCH /shifts/:id`. Only the fields sent change. Does not move anyone already assigned (D-082). */
export class UpdateShiftDto extends PartialType(CreateShiftDto) {}
