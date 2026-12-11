import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AttendanceModule } from '../attendance/attendance.module.js';
import { RequestActorInterceptor } from '../common/request-actor.js';
import { AgencyAccessGuard } from '../subscriptions/agency-access.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { PresenceModule } from '../presence/presence.module.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionsModule } from '../permissions/permissions.module.js';
import { AuthController } from './auth.controller.js';
import { SessionSecurityController } from './session-security.controller.js';
import { SessionSecurityService } from './session-security.service.js';
import { AuthService } from './auth.service.js';
import { Clock, LoginThrottle } from './login-throttle.js';
import { MfaController } from './mfa/mfa.controller.js';
import { MfaService } from './mfa/mfa.service.js';
import { RolesGuard } from './roles.guard.js';
import { SessionGuard } from './session.guard.js';
import { jwtSecret, sessionTtlSeconds } from './session.js';
import { VendorAuthController } from './vendor-auth.controller.js';
import { VendorAuthService } from './vendor-auth.service.js';

@Module({
  imports: [
    SubscriptionsModule,
    PresenceModule,
    PermissionsModule,
    AttendanceModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: jwtSecret(config),
        signOptions: {
          algorithm: 'HS256',
          expiresIn: sessionTtlSeconds(config),
        },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [
    AuthController,
    MfaController,
    SessionSecurityController,
    VendorAuthController,
  ],
  // Order matters: SessionGuard sets request.user, then AgencyAccessGuard applies the agency's access state (T-826, D-750), then RolesGuard checks its role, then PermissionGuard checks the route's module action (T-864).
  providers: [
    AuthService,
    MfaService,
    SessionSecurityService,
    VendorAuthService,
    Clock,
    LoginThrottle,
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: AgencyAccessGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_INTERCEPTOR, useClass: RequestActorInterceptor },
  ],
})
export class AuthModule {}
