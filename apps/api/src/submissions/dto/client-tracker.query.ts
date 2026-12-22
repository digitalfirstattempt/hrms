import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim } from '../../common/text.js';

/** The tracker's sortable columns (T-2503). */
export const CLIENT_TRACKER_SORT_KEYS = [
  'createdAt',
  'clientFormFilledAt',
  'name',
  'phone',
  'email',
  'qualification',
  'experience',
  'dateOfBirth',
  'position',
  'client',
  'owner',
  'vendor',
  'stage',
  'outcome',
] as const;
export type ClientTrackerSortKey = (typeof CLIENT_TRACKER_SORT_KEYS)[number];
export type ClientTrackerSort =
  ClientTrackerSortKey | `-${ClientTrackerSortKey}`;

/** Allowed `sort` values. A leading `-` sorts descending. */
export const CLIENT_TRACKER_SORTS: readonly ClientTrackerSort[] =
  CLIENT_TRACKER_SORT_KEYS.flatMap((key) => [key, `-${key}` as const]);

export const CLIENT_TRACKER_EXPERIENCE = ['FRESHER', 'EXPERIENCED'] as const;
export type ClientTrackerExperience =
  (typeof CLIENT_TRACKER_EXPERIENCE)[number];

export const CLIENT_TRACKER_FORM = ['FILLED', 'NOT_FILLED'] as const;
export type ClientTrackerForm = (typeof CLIENT_TRACKER_FORM)[number];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `GET /submissions/client-tracker` (T-2465, T-2492, T-2503): the caller's live submissions with their client form
 * answers. No `clientId` means every client in the caller's scope (no answer columns: those are one client's fields); a
 * `clientId` keeps that client's rows and adds its fields. `requirementId` keeps one job (alone or with its client);
 * `q` matches the candidate's name, phone or email, the job title or the client's name. `interviewFrom` and
 * `interviewTo` are India days (both included) for the latest interview the row shows. Newest put forward first.
 */
export class ClientTrackerQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid requirement.' })
  requirementId?: string;

  /** Who aligned the candidate (the submission's owner). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  ownerId?: string;

  /** Text in the candidate's qualification. */
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Enter the qualification as text.' })
  @MaxLength(100, { message: 'Qualification can be at most 100 characters.' })
  qualification?: string;

  /** Fresher is 0 months, experienced is more; not recorded matches neither. */
  @ApiPropertyOptional({ enum: CLIENT_TRACKER_EXPERIENCE })
  @IsOptional()
  @IsIn(CLIENT_TRACKER_EXPERIENCE, {
    message: 'Choose fresher or experienced.',
  })
  experience?: ClientTrackerExperience;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @Matches(DAY, { message: 'Enter the first interview day as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real first interview day.' })
  interviewFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DAY, { message: 'Enter the last interview day as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real last interview day.' })
  interviewTo?: string;

  /** Whether the client form has stored answers. */
  @ApiPropertyOptional({ enum: CLIENT_TRACKER_FORM })
  @IsOptional()
  @IsIn(CLIENT_TRACKER_FORM, { message: 'Choose filled or not filled.' })
  form?: ClientTrackerForm;

  @ApiPropertyOptional({
    enum: CLIENT_TRACKER_SORTS,
    default: '-createdAt',
  })
  @IsOptional()
  @IsIn(CLIENT_TRACKER_SORTS, { message: 'Choose a valid sort order.' })
  sort: ClientTrackerSort = '-createdAt';
}

/** The tracker's pickers (T-2503): `q` matches the name; `id` keeps one choice, to name the one a link carries. */
export class ClientTrackerOptionsQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid option.' })
  id?: string;
}

/** The tracker's position picker (T-2503): `q` matches the title or the code; `clientId` keeps one client's jobs. */
export class ClientTrackerRequirementOptionsQuery extends ClientTrackerOptionsQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;
}
