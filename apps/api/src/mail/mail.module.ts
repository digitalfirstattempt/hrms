import { Module } from '@nestjs/common';
import {
  MAIL_TRANSPORT_FACTORY,
  MailService,
  smtpTransportFactory,
} from './mail.service.js';

/** Email over SMTP (T-511, D-099). Import it and inject `MailService`; nothing else sends mail. */
@Module({
  providers: [
    MailService,
    { provide: MAIL_TRANSPORT_FACTORY, useValue: smtpTransportFactory },
  ],
  exports: [MailService],
})
export class MailModule {}
