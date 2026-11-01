-- Daily goals sit on the monthly row; the team target is one row per Team Lead per month (T-817).
ALTER TABLE "performance_targets" ADD CONSTRAINT "performance_targets_daily_range" CHECK ("dailySubmissionsTarget" BETWEEN 0 AND 500 AND "dailyJoiningsTarget" BETWEEN 0 AND 500);
ALTER TABLE "performance_team_targets" ADD CONSTRAINT "performance_team_targets_month_first_day" CHECK (EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "performance_team_targets" ADD CONSTRAINT "performance_team_targets_range" CHECK ("submissionsTarget" BETWEEN 0 AND 100000 AND "joiningsTarget" BETWEEN 0 AND 100000);
