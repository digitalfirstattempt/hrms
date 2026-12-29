import {
  CONSENT_SOURCES,
  DATA_MIGRATION_ENTITIES,
  type ConsentSource,
  type DataMigrationEntity,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const ENTITY_MESSAGE = 'Choose clients, jobs or candidates.';

/** The text field of the mapping step that rides next to `file`. */
export class MigrationPreviewDto {
  @ApiProperty({ enum: DATA_MIGRATION_ENTITIES })
  @IsIn(DATA_MIGRATION_ENTITIES, { message: ENTITY_MESSAGE })
  entity: DataMigrationEntity;
}

/** The text fields that ride in the multipart body next to `file` (T-870). */
export class MigrationImportDto extends MigrationPreviewDto {
  /** JSON object: field key to the file's header text, for example `{"externalId":"Id","name":"Company"}`. */
  @ApiProperty({ example: '{"externalId":"Id","name":"Company"}' })
  @IsString()
  @IsNotEmpty({ message: 'Choose which columns to import.' })
  @MaxLength(8000)
  mapping: string;

  /** JSON object: custom field id to the file's header text (T-2428, D-950). A field id that is not a live field of this kind the caller may see is refused. */
  @ApiPropertyOptional({ example: '{"<field id>":"Region"}' })
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  customMapping?: string;

  /** Where the consent in a candidate file's consent column came from; needed when that column is mapped. */
  @ApiPropertyOptional({ enum: CONSENT_SOURCES })
  @IsOptional()
  @IsIn(CONSENT_SOURCES, { message: 'Choose how the consent was given.' })
  consentSource?: ConsentSource;

  /** `true` checks every row and writes nothing (the dry run). */
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @Transform(({ value }: { value: unknown }) => {
    const word = typeof value === 'string' ? value.trim().toLowerCase() : value;
    if (word === 'true') return true;
    if (word === 'false') return false;
    return value;
  })
  @IsOptional()
  @IsBoolean({ message: 'Send validateOnly as true or false.' })
  validateOnly?: boolean;

  /** `true` fills the blank fields of ids imported before (clients and jobs only); a field with a value is never changed. Default: such rows are skipped. */
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @Transform(({ value }: { value: unknown }) => {
    const word = typeof value === 'string' ? value.trim().toLowerCase() : value;
    if (word === 'true') return true;
    if (word === 'false') return false;
    return value;
  })
  @IsOptional()
  @IsBoolean({ message: 'Send updateExisting as true or false.' })
  updateExisting?: boolean;
}

export class ListMigrationRunsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: DATA_MIGRATION_ENTITIES })
  @IsOptional()
  @IsIn(DATA_MIGRATION_ENTITIES, { message: ENTITY_MESSAGE })
  entity?: DataMigrationEntity;
}
