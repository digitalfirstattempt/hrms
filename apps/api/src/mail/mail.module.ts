import { Module } from '@nestjs/common';
import { JoiningConfirmationService } from './joining-confirmation.service.js';
import { SelectedConfirmationService } from './selected-confirmation.service.js';
import {
  MAIL_TRANSPORT_FACTORY,
  MailService,
  smtpTransportFactory,
} from './mail.service.js';

/** Email over SMTP (T-511, D-099). Import it and inject `MailService`; nothing else sends mail. */
@Module({
  providers: [
    MailService,
    JoiningConfirmationService,
    SelectedConfirmationService,
    { provide: MAIL_TRANSPORT_FACTORY, useValue: smtpTransportFactory },
  ],
  exports: [
    MailService,
    JoiningConfirmationService,
    SelectedConfirmationService,
  ],
})
export class MailModule {}
