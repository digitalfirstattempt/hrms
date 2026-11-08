import { Module } from '@nestjs/common';
import { CandidatesModule } from '../candidates/candidates.module.js';
import { ClientsModule } from '../clients/clients.module.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { RequirementsModule } from '../requirements/requirements.module.js';
import { SubmissionsModule } from '../submissions/submissions.module.js';
import { DataMigrationController } from './data-migration.controller.js';
import { DataMigrationService } from './data-migration.service.js';
import { DataMigrationUndoService } from './data-migration-undo.service.js';

/** Agency data migration (T-870, F-137): the Owner's import of an old CRM or ATS export, with its reconciliation. */
@Module({
  imports: [
    ClientsModule,
    RequirementsModule,
    SubmissionsModule,
    CandidatesModule,
    IntegrationsModule,
  ],
  controllers: [DataMigrationController],
  providers: [DataMigrationService, DataMigrationUndoService],
})
export class DataMigrationModule {}
