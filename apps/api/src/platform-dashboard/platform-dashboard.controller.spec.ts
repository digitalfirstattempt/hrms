import { describeRoutes } from '../clients/route-metadata.helper-spec.js';
import { PlatformDashboardController } from './platform-dashboard.controller.js';

describeRoutes(PlatformDashboardController, [
  {
    handler: 'get',
    method: 'GET',
    path: 'platform-dashboard',
    roles: ['BOSS'],
    args: ['user'],
    service: 'get',
  },
]);
