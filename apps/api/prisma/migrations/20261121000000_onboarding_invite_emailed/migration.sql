-- T-830d (D-924): emailing an onboarding link is logged as an event. Additive.
-- AlterEnum
ALTER TYPE "ClientOnboardingEventKind" ADD VALUE 'EMAILED';
