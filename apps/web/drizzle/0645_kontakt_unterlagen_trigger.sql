-- Unterlagen am Kontakt (#4066): Bezeichnung und Datum sind änderbar, die Zeile löschbar, jeder Stand steht im Audit-Log. Kein
-- TRUNCATE, das liefe am Audit-Log vorbei. Die Tabelle liegt außerhalb jedes Siegels.
CREATE TRIGGER contact_files_audit AFTER INSERT OR UPDATE OR DELETE ON contact_files
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
--> statement-breakpoint
CREATE TRIGGER contact_files_no_truncate BEFORE TRUNCATE ON contact_files
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
