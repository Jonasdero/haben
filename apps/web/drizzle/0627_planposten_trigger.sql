-- Planposten der Liquiditätsvorschau (#2760): änderbar und löschbar, jede Änderung steht im Audit-Log. Kein TRUNCATE, das liefe
-- am Audit-Log vorbei. Die Tabelle liegt außerhalb jedes Siegels.
CREATE TRIGGER liquidity_plan_items_audit AFTER INSERT OR UPDATE OR DELETE ON liquidity_plan_items
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
--> statement-breakpoint
CREATE TRIGGER liquidity_plan_items_no_truncate BEFORE TRUNCATE ON liquidity_plan_items
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
