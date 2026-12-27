-- „Nicht mehr vorschlagen“ an einer regelmäßigen Abbuchung (#4063): steht im Audit-Log. Kein TRUNCATE, das liefe am Audit-Log
-- vorbei. Die Tabelle liegt außerhalb jedes Siegels.
CREATE TRIGGER recurring_document_dismissals_audit AFTER INSERT OR UPDATE OR DELETE ON recurring_document_dismissals
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
--> statement-breakpoint
CREATE TRIGGER recurring_document_dismissals_no_truncate BEFORE TRUNCATE ON recurring_document_dismissals
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
