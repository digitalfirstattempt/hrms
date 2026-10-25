import { CreatePayComponentDto } from '../../common/pay-component/create-pay-component.dto.js';

/** `POST /employer-contribution-components` (T-754, D-084). Owner only. Rules across fields are checked by the service. */
export class CreateEmployerContributionComponentDto extends CreatePayComponentDto {}
