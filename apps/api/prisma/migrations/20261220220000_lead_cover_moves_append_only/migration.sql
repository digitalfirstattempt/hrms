-- client_lead_cover_moves (T-2156) is an Audit Center source and is only ever inserted, so it is append-only like the
-- other log tables (T-2154, D-22154).
CREATE TRIGGER "client_lead_cover_moves_append_only"
  BEFORE UPDATE OR DELETE ON "client_lead_cover_moves"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
