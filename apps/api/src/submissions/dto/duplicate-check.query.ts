import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

/** `GET /submissions/duplicate-check`: the candidate, and the job they are about to be put forward for. */
export class DuplicateCheckQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate.' })
  candidateId: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a requirement.' })
  requirementId?: string;
}
