import { CreatePayComponentDto } from '../../common/pay-component/create-pay-component.dto.js';

/** `POST /earning-components` (T-750, D-083). Owner only. Rules across fields are checked by the service. */
export class CreateEarningComponentDto extends CreatePayComponentDto {}
