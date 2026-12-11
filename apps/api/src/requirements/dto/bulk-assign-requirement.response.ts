import { ApiProperty } from '@nestjs/swagger';
import { RequirementResponse } from './requirement.response.js';

/**
 * The answer to a bulk send (T-2445, D-22445): the requirement after the change, and per kind which targets were
 * added now and which were already on it (left as they were, no new row).
 */
export class BulkAssignRequirementResponse {
  @ApiProperty({ type: RequirementResponse })
  requirement: RequirementResponse;

  @ApiProperty({ type: [String], format: 'uuid' })
  addedUserIds: string[];

  @ApiProperty({ type: [String], format: 'uuid' })
  skippedUserIds: string[];

  @ApiProperty({ type: [String], format: 'uuid' })
  addedVendorIds: string[];

  @ApiProperty({ type: [String], format: 'uuid' })
  skippedVendorIds: string[];
}

/** The answer to a bulk removal (T-2454, D-22454): the requirement after the change, and who was taken off now or was not on it. */
export class BulkUnassignRequirementResponse {
  @ApiProperty({ type: RequirementResponse })
  requirement: RequirementResponse;

  @ApiProperty({ type: [String], format: 'uuid' })
  removedUserIds: string[];

  @ApiProperty({ type: [String], format: 'uuid' })
  skippedUserIds: string[];

  @ApiProperty({ type: [String], format: 'uuid' })
  removedVendorIds: string[];

  @ApiProperty({ type: [String], format: 'uuid' })
  skippedVendorIds: string[];
}
