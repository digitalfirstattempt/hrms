-- T-1490, D-891: the hourly runner tells the client's Manager and the Owners when an agreement enters the renewal window.
-- One notice kind; the once-per-expiry-day key reuses notifications."documentKey". The value is not used in this file.
ALTER TYPE "NotificationKind" ADD VALUE 'AGREEMENT_RENEWAL_DUE';
