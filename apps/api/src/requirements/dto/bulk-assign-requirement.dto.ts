import { RequirementTargetsDto } from './requirement-targets.dto.js';

export { MAX_BULK_VENDORS } from './requirement-targets.dto.js';

/**
 * `POST /requirements/:id/assignments/bulk` (T-2445, D-22445): puts many team leads and recruiters on a requirement and
 * shares it with many vendors in one request. Name at least one of either; the service answers 400 when both are empty.
 */
export class BulkAssignRequirementDto extends RequirementTargetsDto {}

/**
 * `POST /requirements/:id/assignments/bulk-remove` (T-2454): takes many team leads, recruiters and vendors off a
 * requirement in one request. Name at least one of either.
 */
export class BulkUnassignRequirementDto extends RequirementTargetsDto {}
