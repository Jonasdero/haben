-- Vorsteuer je Betrieb (#484): betriebe.ohne_vorsteuerabzug (null = wie die Firmendaten) und document_splits.vorsteuer_anteil
-- (§ 15 Abs. 4 UStG, beim Buchen je betrieblicher Position festgehalten); ohne set_config stünde die neue seal_formats-Zeile
-- ohne Akteur im Audit-Log.
SELECT set_config('haben.actor', 'system:migration', true);
--> statement-breakpoint
SELECT haben_migration_begin();--> statement-breakpoint
ALTER TABLE "betriebe" ADD COLUMN "ohne_vorsteuerabzug" boolean;--> statement-breakpoint
ALTER TABLE "document_splits" ADD COLUMN "vorsteuer_anteil" smallint;--> statement-breakpoint
ALTER TABLE "document_splits" ADD CONSTRAINT "document_splits_vorsteuer_anteil_range" CHECK ("document_splits"."vorsteuer_anteil" between 0 and 10000);--> statement-breakpoint
-- Neue Spalte an document_splits, einer Kindtabelle von documents: Format 4 liest sie, mit denselben Teilen wie Format 3 (0519).
-- Festgeschriebene Belege behalten NULL; ihre Siegel bleiben in Format 3 (docs/entwicklung.md, Versiegelte Tabellen ändern).
DO $$
DECLARE
  spec jsonb := jsonb_build_object('art', 'documents', 'tabelle', 'documents', 'teile', jsonb_build_array(
    jsonb_build_object('tabelle', 'document_amounts', 'fk', 'document_id', 'reihenfolge', jsonb_build_array('id')),
    jsonb_build_object('tabelle', 'document_splits', 'fk', 'document_id', 'reihenfolge', jsonb_build_array('position'))));
BEGIN
  EXECUTE haben_seal_builder_sql('haben_doc_documents_4', spec);
  PERFORM haben_seal_format('documents', 'haben_doc_documents_4', haben_seal_paths('documents', spec));
END;
$$;
--> statement-breakpoint
SELECT haben_migration_check();
--> statement-breakpoint
SELECT set_config('haben.actor', '', true);
