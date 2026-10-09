import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

/** A team lead or recruiter to put on a requirement. */
export class AssignRequirementDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a team lead or recruiter.' })
  userId: string;
}
