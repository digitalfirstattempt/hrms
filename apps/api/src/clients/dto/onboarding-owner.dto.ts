import { ROLES, type Page, type Role } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, ValidateIf } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { ClientManager } from './client.response.js';

/** `PUT /onboarding-owner`: the agency's default onboarding owner (T-1715, D-2191); `null` clears it. */
export class SetDefaultOnboardingOwnerDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((_o, value) => value !== null)
  @IsUUID('all', { message: 'Choose a person as the onboarding owner.' })
  userId: string | null;
}

/** The agency's default onboarding owner; null = each client's Manager. */
export class DefaultOnboardingOwnerResponse {
  @ApiProperty({ type: ClientManager, nullable: true })
  owner: ClientManager | null;
}

/** `GET /onboarding-owner/options`: who may own onboarding, for one client's Manager or (no `managerId`) as the default. */
export class OnboardingOwnerOptionsQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a manager.' })
  managerId?: string;
}

export class OnboardingOwnerOption {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

export class OnboardingOwnerOptionPage implements Page<OnboardingOwnerOption> {
  @ApiProperty({ type: [OnboardingOwnerOption] })
  items: OnboardingOwnerOption[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
