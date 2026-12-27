-- Abgelöste Spalten nehmen keine neuen Werte mehr an (#1975, docs/adr/belege-positionen.md): Kategorie, eigenes Konto und
-- Privatanteil eines Belegs stehen je Position in document_splits. Altbestand bleibt lesbar, eine Zeile mit altem Wert lässt sich
-- weiter ändern und leeren; nur neuer oder geänderter Inhalt scheitert.
--
-- Trigger statt CHECK: Einen CHECK, auch NOT VALID, prüft Postgres bei jedem späteren UPDATE einer alten Zeile
-- (https://www.postgresql.org/docs/current/sql-altertable.html, ADD table_constraint NOT VALID). Zeilen-Trigger feuern in der
-- Reihenfolge ihrer Namen: documents_locked kommt vor documents_retired_…, an festgeschriebenen Belegen meldet also weiter die
-- Festschreibung. Register und Test: apps/web/src/server/db/retired-columns.ts
SELECT haben_migration_begin();
--> statement-breakpoint
CREATE FUNCTION haben_reject_retired_column() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '%.% ist abgelöst und nimmt keine neuen Werte an, sie gehören in % (%)', TG_TABLE_NAME, TG_ARGV[0], TG_ARGV[1], TG_ARGV[2];
END;
$$;
--> statement-breakpoint
CREATE TRIGGER documents_retired_category_insert BEFORE INSERT ON documents
FOR EACH ROW WHEN (NEW.category IS NOT NULL)
EXECUTE FUNCTION haben_reject_retired_column('category', 'document_splits.category', '#1975');
--> statement-breakpoint
CREATE TRIGGER documents_retired_category_update BEFORE UPDATE ON documents
FOR EACH ROW WHEN (NEW.category IS NOT NULL AND NEW.category IS DISTINCT FROM OLD.category)
EXECUTE FUNCTION haben_reject_retired_column('category', 'document_splits.category', '#1975');
--> statement-breakpoint
CREATE TRIGGER documents_retired_own_account_id_insert BEFORE INSERT ON documents
FOR EACH ROW WHEN (NEW.own_account_id IS NOT NULL)
EXECUTE FUNCTION haben_reject_retired_column('own_account_id', 'document_splits.own_account_id', '#1975');
--> statement-breakpoint
CREATE TRIGGER documents_retired_own_account_id_update BEFORE UPDATE ON documents
FOR EACH ROW WHEN (NEW.own_account_id IS NOT NULL AND NEW.own_account_id IS DISTINCT FROM OLD.own_account_id)
EXECUTE FUNCTION haben_reject_retired_column('own_account_id', 'document_splits.own_account_id', '#1975');
--> statement-breakpoint
CREATE TRIGGER documents_retired_private_share_insert BEFORE INSERT ON documents
FOR EACH ROW WHEN (NEW.private_share <> 0)
EXECUTE FUNCTION haben_reject_retired_column('private_share', 'document_splits (Position privatentnahme)', '#1975');
--> statement-breakpoint
CREATE TRIGGER documents_retired_private_share_update BEFORE UPDATE ON documents
FOR EACH ROW WHEN (NEW.private_share <> 0 AND NEW.private_share IS DISTINCT FROM OLD.private_share)
EXECUTE FUNCTION haben_reject_retired_column('private_share', 'document_splits (Position privatentnahme)', '#1975');
--> statement-breakpoint
SELECT haben_migration_check();
