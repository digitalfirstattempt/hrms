-- T-1541, D-880: bell notices for the support desk. Additive; the values are not used in this file.
ALTER TYPE "NotificationKind" ADD VALUE 'SUPPORT_REQUEST_RAISED';
ALTER TYPE "NotificationKind" ADD VALUE 'SUPPORT_REQUEST_UPDATED';
