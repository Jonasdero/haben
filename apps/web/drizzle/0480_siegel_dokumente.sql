-- Siegel über Dokumente mit Formatversion statt über die Zeile (#2780), nach dem Verfahren aus @speicherstadt/gobd-kern
-- 0.4 (src/sql/siegel.ts, umstellung.ts, pruefung.ts, migration.ts), übertragen auf die Tabellen und Arten von Haben.
--
-- 1. Versiegelt wird ein Dokument: ein JSON-Text, den eine Dokumentfunktion je Art und Format (haben_doc_<art>_<format>)
--    beim Festschreiben aus den Tabellen baut, samt Kindzeilen in fester Reihenfolge. Er liegt nur anhängbar in
--    seal_documents, das Siegel ist der SHA-256 über ihn. Die Dokumentfunktionen sind mit BEGIN ATOMIC angelegt und nennen
--    jede Spalte einzeln: Sie folgen dem Umbenennen von Tabelle und Spalte, die Feldnamen im Dokument bleiben.
-- 2. PDFs (bytea) stehen nicht im Dokument, sondern einmal unter ihrem SHA-256 in seal_contents; im Dokument der Hash.
-- 3. Bestand: Zu jedem Siegel liegt der Text, über den sein Hash ging, als Format 0, gebaut wie haben_seal_digest (0353)
--    ihn rechnete. Kein Siegel wird neu ausgestellt. War eines schon gebrochen, ist sein Text der Stand jetzt, und der Befund
--    bleibt derselbe. Neue Siegel bekommen Format 1.
-- 4. haben_integrity_problems rechnet jedes Siegel aus seinem Dokument nach und gleicht die Tabellen getrennt davon mit dem
--    Dokument ab (art 'abgleich'). Für Format 0 gelten weiter die Prüfungen auf Spalten und Kindtabellen, die ein älteres
--    Siegel nicht abdeckt (#1574), mit den Standardwerten, wie sie bei dieser Migration stehen (haben_seal_legacy_defaults):
--    Ein später geänderter Standardwert ändert die Prüfung nicht mehr (#1580).
-- 5. haben_migration_begin() und haben_migration_check() klammern künftige Migrationen an versiegelten Tabellen: Eine
--    Migration, die einen neuen Befund erzeugt, bricht ab. Diese Migration läuft selbst so.
--
-- haben_seal_digest und haben_seal_columns bleiben für den Prüfwert des Jahresabschlusses (haben_year_digest, 0098).
--
-- Quelle: GoBD, BMF-Schreiben vom 28.11.2019, Rz. 142 Nr. 1: Bei einer Migration darf nur das Format der Daten umgesetzt
-- werden, die Änderungen sind zu dokumentieren; dafür steht der Hinweis in der Kette. Verfahren und Befundarten:
-- Speicherstadt/bausteine#37.
SELECT set_config('haben.actor', 'system:migration', true);
--> statement-breakpoint
-- Befunde vor der Umstellung mit der Prüfung bis hierher (0353), für haben_migration_check() am Ende
-- Den Kopf der Kette vorher fortschreiben wie in haben_migration_check, sonst stünde hier ein Befund am Kopf, der danach fehlt
SET CONSTRAINTS audit_log_chain_head IMMEDIATE;
--> statement-breakpoint
SET CONSTRAINTS audit_log_chain_head DEFERRED;
--> statement-breakpoint
CREATE TEMP TABLE haben_migration_befunde ON COMMIT DROP AS SELECT * FROM haben_integrity_problems(2147483647);
--> statement-breakpoint
CREATE TRIGGER seal_formats_append_only BEFORE UPDATE OR DELETE ON seal_formats
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
--> statement-breakpoint
CREATE TRIGGER seal_formats_no_truncate BEFORE TRUNCATE ON seal_formats
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
-- Ein Format gilt nur so, wie es in der Kette steht (haben_integrity_problems)
CREATE TRIGGER seal_formats_audit AFTER INSERT OR UPDATE OR DELETE ON seal_formats
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
--> statement-breakpoint
CREATE TRIGGER seal_documents_append_only BEFORE UPDATE OR DELETE ON seal_documents
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
--> statement-breakpoint
CREATE TRIGGER seal_documents_no_truncate BEFORE TRUNCATE ON seal_documents
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
CREATE TRIGGER seal_contents_append_only BEFORE UPDATE OR DELETE ON seal_contents
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
--> statement-breakpoint
CREATE TRIGGER seal_contents_no_truncate BEFORE TRUNCATE ON seal_contents
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
-- Was sich an einem Format nicht mehr heilen ließe, hält die Tabelle selbst, auch bei einem INSERT an haben_seal_format
-- vorbei: Formate zählen fortlaufend (das höchste gilt für neue Siegel, eine frei gewählte Nummer bliebe für immer die
-- neueste), und ein Verweis auf Inhalte ist ein Pfad nur aus Schlüsseln und [*], der an keinem Dokument scheitert.
CREATE FUNCTION haben_seal_format_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  naechstes integer := (SELECT max(f.format) + 1 FROM seal_formats f WHERE f.table_name = NEW.table_name);
BEGIN
  IF NEW.format <> naechstes OR (naechstes IS NULL AND NEW.format NOT IN (0, 1)) THEN
    RAISE EXCEPTION 'Formate der Art % zählen fortlaufend, das nächste ist %', NEW.table_name, coalesce(naechstes, 1) USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT FROM unnest(NEW.content_paths::text[]) AS q WHERE q !~ '^\$(\."([^"\\]|\\.)*"|\[\*\])+$') THEN
    RAISE EXCEPTION 'Ein Verweis auf Inhalte ist ein Pfad aus Schlüsseln und [*], etwa $.pdf' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER seal_formats_rules BEFORE INSERT ON seal_formats
  FOR EACH ROW EXECUTE FUNCTION haben_seal_format_rules();
--> statement-breakpoint
-- Ruft eine Dokumentfunktion mit fester Textform auf, unabhängig von der Sitzung (wie haben_seal_digest, dazu DateStyle und
-- lc_monetary wie im Kern); NULL, wenn es die Zeile nicht gibt.
-- https://www.postgresql.org/docs/16/runtime-config-client.html#RUNTIME-CONFIG-CLIENT-FORMAT
CREATE FUNCTION haben_seal_build(builder text, rid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET TimeZone = 'UTC' SET DateStyle = 'ISO, MDY' SET bytea_output = 'hex' SET IntervalStyle = 'postgres' SET extra_float_digits = 1
SET lc_monetary = 'C' SET search_path = public, pg_temp
AS $$
DECLARE
  doc jsonb;
BEGIN
  EXECUTE format('SELECT public.%I($1)', builder) INTO doc USING rid;
  RETURN doc;
END;
$$;
--> statement-breakpoint
-- JSON-Pfad zu einem Feld über seine Schlüssel, etwa $."invoices"."pdf"
CREATE FUNCTION haben_seal_path(VARIADIC keys text[]) RETURNS jsonpath
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT ('$' || string_agg('.' || to_json(k)::text, '' ORDER BY i))::jsonpath FROM unnest(keys) WITH ORDINALITY AS u(k, i)
$$;
--> statement-breakpoint
-- Die SHA-256 der Inhalte, auf die ein Dokument an den Stellen seines Formats verweist. Steht dort null, gibt es keinen
-- Inhalt. Leer, wenn das Dokument kein JSON ist.
CREATE FUNCTION haben_seal_refs(body text, paths jsonpath[]) RETURNS SETOF text
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
  IF cardinality(paths) > 0 AND pg_input_is_valid(body, 'jsonb') THEN
    RETURN QUERY SELECT DISTINCT r #>> '{}'
                   FROM unnest(paths) AS q CROSS JOIN LATERAL jsonb_path_query(body::jsonb, q, '{}', true) AS r
                  WHERE jsonb_typeof(r) = 'string';
  END IF;
END;
$$;
--> statement-breakpoint
-- Nur Format 0: der Text, über den der Hash ging, mit den Inhalten wieder eingesetzt, wo das Format einen Verweis nennt
-- ($."tabelle"."spalte"), als Hex wie in haben_seal_digest. NULL, wenn ein Inhalt fehlt oder das Dokument kein solches
-- JSON mehr ist; dazu passt kein Siegel.
CREATE FUNCTION haben_seal_hashed(body text, paths jsonpath[]) RETURNS text
LANGUAGE plpgsql STABLE
SET bytea_output = 'hex' SET search_path = public, pg_temp
AS $$
DECLARE
  doc jsonb;
  v record;
  inhalt bytea;
BEGIN
  IF NOT pg_input_is_valid(body, 'jsonb') THEN
    RETURN NULL;
  END IF;
  doc := body::jsonb;
  IF jsonb_typeof(doc) <> 'object' THEN
    RETURN NULL;
  END IF;
  FOR v IN SELECT t.key AS tbl, f.key AS feld, f.value #>> '{}' AS sha256
             FROM jsonb_each(doc) AS t
            CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(t.value) = 'object' THEN t.value ELSE '{}'::jsonb END) AS f
            WHERE jsonb_typeof(f.value) = 'string' AND haben_seal_path(t.key, f.key)::text = ANY (paths::text[]) LOOP
    SELECT c.content INTO inhalt FROM seal_contents c WHERE c.sha256 = v.sha256;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    doc := jsonb_set(doc, ARRAY[v.tbl, v.feld], to_jsonb(inhalt));
  END LOOP;
  RETURN doc::text;
END;
$$;
--> statement-breakpoint
-- Nur Format 0: aus dem Dokument einer Dokumentfunktion von Format 0 (alle Spalten und Kindtabellen) die Teile und Spalten,
-- die ein altes Siegel abdeckt (seals.columns), in der Form, die haben_seal_digest gehasht hat
CREATE FUNCTION haben_seal_legacy(doc jsonb, cols jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_object_agg(c.key, CASE jsonb_typeof(doc -> c.key)
           WHEN 'array' THEN (SELECT coalesce(jsonb_agg(haben_pick(a.e, c.value) ORDER BY a.i), '[]'::jsonb)
                                FROM jsonb_array_elements(doc -> c.key) WITH ORDINALITY AS a(e, i))
           WHEN 'object' THEN haben_pick(doc -> c.key, c.value)
           ELSE coalesce(doc -> c.key, 'null'::jsonb) END), '{}'::jsonb)
    FROM jsonb_each(CASE WHEN jsonb_typeof(cols) = 'object' THEN cols ELSE '{}'::jsonb END) AS c
$$;
--> statement-breakpoint
-- Passen die Tabellen zum Dokument? doc ist, was die Dokumentfunktion des Formats heute baut. Bei Format 0 zählen nur die
-- Teile und Spalten des alten Siegels. plpgsql: Ein Dokument, das kein JSON mehr ist, ist ein Befund statt eines Abbruchs.
CREATE FUNCTION haben_seal_matches(body text, doc jsonb, nr integer, cols jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
  IF doc IS NULL OR NOT pg_input_is_valid(body, 'jsonb') THEN
    RETURN false;
  END IF;
  IF nr = 0 THEN
    RETURN haben_seal_legacy(doc, cols) = body::jsonb;
  END IF;
  RETURN doc = body::jsonb;
END;
$$;
--> statement-breakpoint
-- Nur Format 0, wie bisher in haben_integrity_problems (0353, #1574): Was ein älteres Siegel nicht abdeckt, muss leer oder
-- beim Standardwert bleiben. teile nennt je Teil des Dokuments seine Spalten (haben_seal_legacy_defaults), standard die
-- ausgewerteten Standardwerte als "teil.spalte", unauswertbar die Spalten, deren Standardwert sich nicht auswerten ließ.
CREATE FUNCTION haben_seal_uncovered(doc jsonb, cols jsonb, teile jsonb, standard jsonb, unauswertbar text[]) RETURNS SETOF text
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT format('Zeile in %s eingefügt, die das Siegel nicht abdeckt', p.key)
    FROM jsonb_each(teile) AS p
   WHERE jsonb_typeof(cols) = 'object' AND NOT cols ? p.key
     AND jsonb_typeof(doc -> p.key) = 'array' AND jsonb_array_length(doc -> p.key) > 0
  UNION
  SELECT format('Spalte %s.%s geändert, die das Siegel nicht abdeckt', p.key, c.key)
    FROM jsonb_each(teile) AS p
   CROSS JOIN LATERAL jsonb_object_keys(p.value) AS c(key)
   CROSS JOIN LATERAL jsonb_array_elements(CASE jsonb_typeof(doc -> p.key) WHEN 'array' THEN doc -> p.key
                                                WHEN 'object' THEN jsonb_build_array(doc -> p.key) ELSE '[]'::jsonb END) AS e
   WHERE jsonb_typeof(cols) = 'object' AND cols ? p.key AND NOT (cols -> p.key) ? c.key
     AND NOT (p.key || '.' || c.key) = ANY (unauswertbar)
     AND nullif(e -> c.key, 'null'::jsonb) IS DISTINCT FROM standard -> (p.key || '.' || c.key)
$$;
--> statement-breakpoint
-- Zeilen einer Art mit ihrem Stand: fest, wenn festgeschrieben bzw. gebucht (Anlage wie haben_reject_booked_asset, 0342).
-- BEGIN ATOMIC bindet die Abfrage an Tabellen und Spalten: Sie folgt dem Umbenennen. Eine neue Art kommt hierher.
CREATE FUNCTION haben_seal_rows(kind text) RETURNS TABLE (id uuid, fest boolean)
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT t.id, t.locked_at IS NOT NULL FROM journal_entries t WHERE $1 = 'journal_entries'
  UNION ALL SELECT t.id, t.locked_at IS NOT NULL FROM invoices t WHERE $1 = 'invoices'
  UNION ALL SELECT t.id, t.locked_at IS NOT NULL FROM documents t WHERE $1 = 'documents'
  UNION ALL SELECT t.id, t.locked_at IS NOT NULL FROM vat_returns t WHERE $1 = 'vat_returns'
  UNION ALL SELECT t.id, true FROM cash_entries t WHERE $1 = 'cash_entries'
  UNION ALL SELECT t.id, true FROM allocations t WHERE $1 = 'allocations'
  UNION ALL SELECT t.id, true FROM pauschalen t WHERE $1 = 'pauschalen'
  UNION ALL SELECT t.id, true FROM asset_depreciations t WHERE $1 = 'asset_depreciations'
  UNION ALL SELECT t.id, true FROM document_cancellations t WHERE $1 = 'document_cancellations'
  UNION ALL SELECT t.id, t.locked_at IS NOT NULL FROM payslips t WHERE $1 = 'payslips'
  UNION ALL SELECT t.id, true FROM payslip_cancellations t WHERE $1 = 'payslip_cancellations'
  UNION ALL SELECT t.id, t.locked_at IS NOT NULL FROM quotes t WHERE $1 = 'quotes'
  UNION ALL SELECT t.id, EXISTS (SELECT 1 FROM asset_depreciations d WHERE d.asset_id = t.id) OR t.opening_entry_id IS NOT NULL
              FROM assets t WHERE $1 = 'assets';
END;
--> statement-breakpoint
-- Anlage einer AfA, für ihr Siegel bei der ersten Buchung (haben_seal mit 'erste_afa')
CREATE FUNCTION haben_seal_asset_of(uuid) RETURNS uuid
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT d.asset_id FROM asset_depreciations d WHERE d.id = $1;
END;
--> statement-breakpoint
-- Felder einer Tabelle für ein Dokument: jede Spalte unter ihrem heutigen Namen, von bytea der SHA-256 als Verweis auf
-- seal_contents. spec.spalten beschränkt auf die genannten, spec.ohne lässt welche aus. jsonb_build_object nimmt höchstens
-- 100 Argumente, daher Gruppen zu 50 Feldern.
CREATE FUNCTION haben_seal_fields(rel regclass, alias text, spec jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(string_agg(g.teil, ' || ' ORDER BY g.gruppe), '''{}''::jsonb')
    FROM (
      SELECT a.gruppe, format('jsonb_build_object(%s)', string_agg(format('%L, %s', a.attname,
               CASE WHEN a.atttypid = 'bytea'::regtype THEN format('encode(sha256(%s.%I), ''hex'')', alias, a.attname)
                    ELSE format('%s.%I', alias, a.attname) END), ', ' ORDER BY a.attnum)) AS teil
        FROM (SELECT attname, attnum, atttypid, (row_number() OVER (ORDER BY attnum) - 1) / 50 AS gruppe
                FROM pg_attribute
               WHERE attrelid = rel AND attnum > 0 AND NOT attisdropped
                 AND (NOT spec ? 'spalten' OR spec -> 'spalten' ? attname::text)
                 AND NOT coalesce(spec -> 'ohne', '[]'::jsonb) ? attname::text) a
       GROUP BY a.gruppe
    ) g
$$;
--> statement-breakpoint
-- Die Stellen, an denen das Dokument auf Inhalte verweist: je bytea-Spalte der Tabelle ihr Feld, mit legacy unter dem
-- Namen der Art (Format 0)
CREATE FUNCTION haben_seal_paths(rel regclass, spec jsonb, legacy text DEFAULT NULL) RETURNS jsonpath[]
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(CASE WHEN legacy IS NULL THEN haben_seal_path(a.attname::text) ELSE haben_seal_path(legacy, a.attname::text) END
                            ORDER BY a.attnum), '{}')
    FROM pg_attribute a
   WHERE a.attrelid = rel AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'bytea'::regtype
     AND (NOT spec ? 'spalten' OR spec -> 'spalten' ? a.attname::text)
     AND NOT coalesce(spec -> 'ohne', '[]'::jsonb) ? a.attname::text
$$;
--> statement-breakpoint
-- CREATE FUNCTION für eine Dokumentfunktion aus einer Beschreibung der Art (Beispiele unten und in docs/entwicklung.md,
-- Migrationen): tabelle, spalten oder ohne, teile (Kindtabellen mit Spalte zum Datensatz und Reihenfolge), zusatz (Teile
-- als SQL-Ausdruck mit $1 für die Zeile). Ohne legacy (ab Format 1) ist die Zeile das Dokument, die Kindzeilen stehen als
-- Liste unter dem Namen ihrer Tabelle ohne Schema, wie haben_seal_format ihn in new_fields festhält (Review #3096); NULL, wenn es die Zeile nicht gibt. Mit legacy die Form von haben_seal_digest für
-- Format 0: jeder Teil unter seinem Namen, auch ohne die Zeile. Die Funktion nennt jede Spalte einzeln und liest ihren
-- Parameter als $1 (unter seinem Namen hätte eine gleichnamige Spalte Vorrang); BEGIN ATOMIC bindet sie an Tabellen und
-- Spalten, sie folgt dem Umbenennen, und Postgres lehnt es ab, eine Spalte, die sie liest, zu löschen oder im Typ zu ändern.
CREATE FUNCTION haben_seal_builder_sql(fn text, spec jsonb, legacy boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  haupt regclass := (spec ->> 'tabelle')::regclass;
  teile text := '';
  teil jsonb;
  zusatz record;
BEGIN
  FOR teil IN SELECT e FROM jsonb_array_elements(coalesce(spec -> 'teile', '[]'::jsonb)) AS e LOOP
    teile := teile || format(', %L, (SELECT coalesce(jsonb_agg(%s ORDER BY %s), ''[]''::jsonb) FROM %s c WHERE c.%I = %s)',
      (SELECT k.relname FROM pg_class k WHERE k.oid = (teil ->> 'tabelle')::regclass), haben_seal_fields((teil ->> 'tabelle')::regclass, 'c', teil),
      (SELECT string_agg(format('c.%I', o), ', ') FROM jsonb_array_elements_text(teil -> 'reihenfolge') AS o),
      (teil ->> 'tabelle')::regclass, teil ->> 'fk', CASE WHEN legacy THEN '$1' ELSE 't.id' END);
  END LOOP;
  FOR zusatz IN SELECT z.key, z.value #>> '{}' AS ausdruck FROM jsonb_each(coalesce(spec -> 'zusatz', '{}'::jsonb)) AS z LOOP
    teile := teile || format(', %L, (%s)', zusatz.key, zusatz.ausdruck);
  END LOOP;
  IF legacy THEN
    RETURN format('CREATE FUNCTION public.%I(rid uuid) RETURNS jsonb LANGUAGE sql STABLE BEGIN ATOMIC SELECT jsonb_build_object(%L, (SELECT %s FROM %s t WHERE t.id = $1)%s); END',
      fn, spec ->> 'art', haben_seal_fields(haupt, 't', spec), haupt, teile);
  END IF;
  RETURN format('CREATE FUNCTION public.%I(rid uuid) RETURNS jsonb LANGUAGE sql STABLE BEGIN ATOMIC SELECT %s%s FROM %s t WHERE t.id = $1; END',
    fn, haben_seal_fields(haupt, 't', spec),
    CASE WHEN teile = '' THEN '' ELSE format(' || jsonb_build_object(%s)', substr(teile, 3)) END, haupt);
END;
$$;
--> statement-breakpoint
-- Neues Format für eine Art, ab jetzt für jedes neue Siegel. Die Dokumentfunktion trägt das Präfix, damit sie im
-- Sollbestand der Sperren steht, und ist mit BEGIN ATOMIC angelegt, damit sie an ihren Spalten hängt; contents nennt als
-- JSON-Pfade, wo ihr Dokument auf Inhalte in seal_contents verweist (haben_seal_paths).
-- new_fields hält fest, was das Format als erstes liest: Spalten, die das vorige Format nicht liest (aus pg_depend beider
-- Dokumentfunktionen), mit dem Standardwert von jetzt, den Zeilen älterer Formate dort haben dürfen, und Kindtabellen, die
-- es gar nicht kennt. Geprüft wird später über das Dokument dieses Formats, also mit seiner Zuordnung der Kindzeilen
-- (teile[].fk) und unter den Schlüsseln, die es heute schreibt; das übersteht Umbenennen und Restore (Review #3096). Die
-- Tabelle der Art ist die mit dem Trigger haben_seal(kind); jede andere steht im Dokument unter ihrem Namen. Liefert das
-- Dokument einer vorhandenen Zeile ein Feld nicht unter seinem Namen, ist die Zuordnung unklar: Abbruch.
-- Umgekehrt liest das neue Format alles, was das vorige las; sonst fiele etwa eine Kindtabelle unbemerkt aus dem Siegel
-- (Review #3096). Eine gewollte Ausnahme nennt die Migration in weglassen als "tabelle.spalte" oder "tabelle".
CREATE FUNCTION haben_seal_format(kind text, builder text, contents jsonpath[] DEFAULT '{}', weglassen text[] DEFAULT '{}') RETURNS integer
LANGUAGE plpgsql
SET TimeZone = 'UTC' SET DateStyle = 'ISO, MDY' SET bytea_output = 'hex' SET IntervalStyle = 'postgres' SET extra_float_digits = 1
SET lc_monetary = 'C' SET search_path = public, pg_temp AS $$
DECLARE
  nr integer := (SELECT coalesce(max(f.format), 0) + 1 FROM seal_formats f WHERE f.table_name = kind);
  sig regprocedure := to_regprocedure(format('public.%I(uuid)', builder));
  vorher regprocedure;
  haupt oid;
  neu jsonb := '[]';
  v record;
  wert jsonb;
  probe jsonb;
  e jsonb;
  probe_text text;
BEGIN
  IF NOT starts_with(builder, 'haben_') OR sig IS NULL
     OR NOT (SELECT f.prorettype = 'jsonb'::regtype AND f.prosqlbody IS NOT NULL FROM pg_proc f WHERE f.oid = sig) THEN
    RAISE EXCEPTION 'Die Dokumentfunktion % muss mit haben_ beginnen, eine uuid nehmen, jsonb liefern und mit BEGIN ATOMIC angelegt sein', builder
      USING ERRCODE = 'check_violation';
  END IF;
  IF nr > 1 OR EXISTS (SELECT 1 FROM seal_formats f WHERE f.table_name = kind AND f.format = 0) THEN
    vorher := (SELECT to_regprocedure(format('public.%I(uuid)', f.builder)) FROM seal_formats f
                WHERE f.table_name = kind AND f.format = nr - 1);
    IF vorher IS NULL THEN
      RAISE EXCEPTION 'Die Dokumentfunktion von Format % für % fehlt', nr - 1, kind USING ERRCODE = 'check_violation';
    END IF;
    SELECT string_agg(format('%s.%s', c.relname, a.attname), ', ' ORDER BY c.relname, a.attnum) INTO probe_text
      FROM (SELECT d.refobjid AS rel, d.refobjsubid AS attnum FROM pg_depend d
             WHERE d.classid = 'pg_proc'::regclass AND d.objid = vorher AND d.refclassid = 'pg_class'::regclass AND d.refobjsubid > 0
            EXCEPT
            SELECT d.refobjid, d.refobjsubid FROM pg_depend d
             WHERE d.classid = 'pg_proc'::regclass AND d.objid = sig AND d.refclassid = 'pg_class'::regclass AND d.refobjsubid > 0) l
      JOIN pg_class c ON c.oid = l.rel
      JOIN pg_attribute a ON a.attrelid = l.rel AND a.attnum = l.attnum AND NOT a.attisdropped
     WHERE NOT format('%s.%s', c.relname, a.attname) = ANY (weglassen) AND NOT c.relname::text = ANY (weglassen);
    IF probe_text IS NOT NULL THEN
      RAISE EXCEPTION 'Die Dokumentfunktion % liest nicht mehr, was Format % las: %. Eine gewollte Ausnahme nennt weglassen', builder, nr - 1, probe_text
        USING ERRCODE = 'check_violation';
    END IF;
    FOR v IN
      WITH liest AS (
        SELECT d.objid AS fn, d.refobjid AS rel, d.refobjsubid AS attnum
          FROM pg_depend d
         WHERE d.classid = 'pg_proc'::regclass AND d.objid IN (sig, vorher) AND d.refclassid = 'pg_class'::regclass
      )
      SELECT l.rel, c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS typ,
             pg_get_expr(ad.adbin, ad.adrelid) AS standard,
             EXISTS (SELECT 1 FROM liest m WHERE m.fn = vorher AND m.rel = l.rel) AS bekannt
        FROM (SELECT rel, attnum FROM liest WHERE fn = sig AND attnum > 0
              EXCEPT SELECT rel, attnum FROM liest WHERE fn = vorher) l
        JOIN pg_class c ON c.oid = l.rel
        JOIN pg_attribute a ON a.attrelid = l.rel AND a.attnum = l.attnum AND NOT a.attisdropped AND a.attgenerated = ''
        LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
       ORDER BY c.relname, a.attnum
    LOOP
      IF haupt IS NULL THEN
        haupt := (SELECT t.tgrelid FROM pg_trigger t
                   WHERE t.tgfoid = 'haben_seal()'::regprocedure AND t.tgnargs >= 1
                     AND split_part(encode(t.tgargs, 'escape'), '\000', 1) = kind
                     AND split_part(encode(t.tgargs, 'escape'), '\000', 2) IS DISTINCT FROM 'erste_afa'
                   ORDER BY t.oid LIMIT 1);
        IF haupt IS NULL THEN
          RAISE EXCEPTION 'Für % gibt es keinen Trigger haben_seal(%), die Tabelle der Art ist unklar', kind, kind USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF v.rel <> haupt AND NOT v.bekannt THEN
        IF NOT neu @> jsonb_build_array(jsonb_build_object('teil', v.relname, 'leer', true)) THEN
          neu := neu || jsonb_build_array(jsonb_build_object('tabelle', v.relname, 'teil', v.relname, 'leer', true));
        END IF;
        CONTINUE;
      END IF;
      wert := NULL;
      IF v.standard IS NOT NULL THEN
        BEGIN
          -- Mit denselben Einstellungen wie haben_seal_build, damit der Wert dieselbe Textform hat wie im Dokument
          EXECUTE format('SELECT to_jsonb((%s)::%s)', v.standard, v.typ) INTO wert;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'Der Standardwert von %.% lässt sich nicht festhalten: %', v.relname, v.attname, SQLERRM USING ERRCODE = 'check_violation';
        END;
      END IF;
      neu := neu || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('tabelle', v.relname, 'feld', v.attname,
        'teil', CASE WHEN v.rel <> haupt THEN v.relname END)) || jsonb_build_object('standard', wert));
    END LOOP;
    -- Gegenprobe an einer vorhandenen Zeile: Steht jedes Feld unter seinem Namen im Dokument?
    IF jsonb_array_length(neu) > 0 THEN
      SELECT haben_seal_build(builder, s.row_id) INTO probe
        FROM seals s WHERE s.table_name = kind ORDER BY s.id DESC LIMIT 1;
      IF probe IS NOT NULL THEN
        FOR e IN SELECT x FROM jsonb_array_elements(neu) AS x LOOP
          -- Fehlt ein Schlüssel, ist jsonb_typeof NULL: auch das ist ein Abbruch (Review #3096)
          IF (e ? 'teil' AND coalesce(jsonb_typeof(probe -> (e ->> 'teil')), 'fehlt') NOT IN ('array', 'object'))
             OR (e ? 'feld' AND NOT e ? 'teil' AND NOT probe ? (e ->> 'feld'))
             OR (e ? 'feld' AND e ? 'teil' AND jsonb_typeof(probe -> (e ->> 'teil')) = 'object' AND NOT (probe -> (e ->> 'teil')) ? (e ->> 'feld'))
             OR (e ? 'feld' AND e ? 'teil' AND jsonb_typeof(probe -> (e ->> 'teil')) = 'array'
                 AND EXISTS (SELECT 1 FROM jsonb_array_elements(probe -> (e ->> 'teil')) AS z WHERE NOT z ? (e ->> 'feld'))) THEN
            RAISE EXCEPTION 'Das Dokument von % führt % nicht unter seinem Namen; die Zuordnung ist unklar', builder,
              coalesce((e ->> 'tabelle') || '.' || (e ->> 'feld'), e ->> 'teil') USING ERRCODE = 'check_violation';
          END IF;
        END LOOP;
      END IF;
    END IF;
  END IF;
  INSERT INTO seal_formats (table_name, format, builder, content_paths, new_fields) VALUES (kind, nr, builder, contents, neu);
  RETURN nr;
END;
$$;
--> statement-breakpoint
-- Sperre für Migrationen an versiegelten Tabellen (wie migration.ts im Kern): haben_migration_begin() merkt sich die
-- Befunde, haben_migration_check() am Ende bricht ab, wenn einer dazugekommen ist. Ein Befund, den es vorher schon gab,
-- hält die Migration nicht auf. Beide in derselben Transaktion wie die Migration.
CREATE FUNCTION haben_migration_begin() RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  DROP TABLE IF EXISTS pg_temp.haben_migration_befunde;
  -- Kopf der Kette vorziehen wie in haben_migration_check, damit beide Seiten ihn gleich sehen
  SET CONSTRAINTS audit_log_chain_head IMMEDIATE;
  SET CONSTRAINTS audit_log_chain_head DEFERRED;
  CREATE TEMP TABLE haben_migration_befunde ON COMMIT DROP AS SELECT * FROM haben_integrity_problems(NULL);
END;
$$;
--> statement-breakpoint
-- In beide Richtungen: Ein Befund, der verschwindet, bricht ebenso ab, etwa wenn eine Migration eine Funktion der Prüfung
-- falsch neu anlegt (Review #3096). Beseitigt eine Migration einen falschen Befund bewusst, sagt sie das mit
-- befunde_beseitigen => true.
CREATE FUNCTION haben_migration_check(befunde_beseitigen boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  b record;
BEGIN
  IF to_regclass('pg_temp.haben_migration_befunde') IS NULL THEN
    RAISE EXCEPTION 'haben_migration_check() ohne haben_migration_begin() in derselben Transaktion' USING ERRCODE = 'check_violation';
  END IF;
  -- Den Kopf der Kette schreibt ein Trigger erst beim Commit fort. Hier vorziehen, sonst gälte jeder Eintrag der Migration
  -- im Audit-Log (etwa ein neues Format) als Befund am Kopf; danach wieder wie zuvor.
  SET CONSTRAINTS audit_log_chain_head IMMEDIATE;
  SET CONSTRAINTS audit_log_chain_head DEFERRED;
  CREATE TEMP TABLE haben_migration_danach ON COMMIT DROP AS SELECT * FROM haben_integrity_problems(NULL);
  SELECT count(*) OVER () AS anzahl, n.* INTO b
    FROM (SELECT * FROM pg_temp.haben_migration_danach EXCEPT SELECT * FROM pg_temp.haben_migration_befunde) n
   ORDER BY n.art, n.tabelle, n.zeile
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Die Migration erzeugt % neue Befunde, zuerst: % % %: %', b.anzahl, b.art, b.tabelle, coalesce(b.zeile, ''), b.befund
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT befunde_beseitigen THEN
    SELECT count(*) OVER () AS anzahl, n.* INTO b
      FROM (SELECT * FROM pg_temp.haben_migration_befunde EXCEPT SELECT * FROM pg_temp.haben_migration_danach) n
     ORDER BY n.art, n.tabelle, n.zeile
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Die Migration lässt % Befunde verschwinden, zuerst: % % %: %', b.anzahl, b.art, b.tabelle, coalesce(b.zeile, ''), b.befund
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  DROP TABLE pg_temp.haben_migration_danach;
  DROP TABLE pg_temp.haben_migration_befunde;
END;
$$;
--> statement-breakpoint
-- Versiegelt eine Zeile mit dem neuesten Format ihrer Art; die Art steht im ersten Argument des Triggers und folgt so keinem
-- Umbenennen der Tabelle. Mit 'erste' bzw. 'erste_afa' (Anlagen, 0353) nur beim ersten Mal: Siegel einer Anlage bei ihrer
-- ersten Buchung, über die Eröffnungsbuchung oder die erste AfA; jede weitere Buchung lässt es, wie es ist. Inhalte (PDF)
-- aus der Zeile selbst, auf die das Dokument verweist, legt der Trigger in seal_contents ab.
-- Zeitpunkt wie in 0347 mit now(); getrennte Rollen wie in 0455 (SECURITY DEFINER, die App liest die Tabellen nur). Zwei
-- Buchungen derselben Anlage laufen nicht nebeneinander: Ihr Eintrag im Audit-Log (Trigger *_audit, vor *_seal) hält schon
-- die Sperre der Kette, deshalb genügt die Abfrage auf ein vorhandenes Siegel.
CREATE OR REPLACE FUNCTION haben_seal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  kind text := TG_ARGV[0];
  rid uuid := NEW.id;
  fmt seal_formats;
  body text;
  feld text;
  seal bigint;
BEGIN
  IF TG_ARGV[1] = 'erste_afa' THEN
    rid := haben_seal_asset_of(NEW.id);
  END IF;
  IF TG_ARGV[1] IS NOT NULL AND EXISTS (SELECT 1 FROM seals s WHERE s.table_name = kind AND s.row_id = rid) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO fmt FROM seal_formats f WHERE f.table_name = kind ORDER BY f.format DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Für % ist kein Format angemeldet', coalesce(kind, TG_TABLE_NAME) USING ERRCODE = 'check_violation';
  END IF;
  body := haben_seal_build(fmt.builder, rid)::text;
  IF body IS NULL THEN
    RAISE EXCEPTION '% liefert kein Dokument für % %', fmt.builder, kind, rid USING ERRCODE = 'check_violation';
  END IF;
  IF cardinality(fmt.content_paths) > 0 THEN
    IF TG_ARGV[1] IS NULL THEN
      FOR feld IN SELECT a.attname FROM pg_attribute a
                   WHERE a.attrelid = TG_RELID AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'bytea'::regtype LOOP
        EXECUTE format('INSERT INTO seal_contents (content) SELECT ($1).%1$I WHERE encode(sha256(($1).%1$I), ''hex'') IN (SELECT haben_seal_refs($2, $3)) ON CONFLICT DO NOTHING', feld)
          USING NEW, body, fmt.content_paths;
      END LOOP;
    END IF;
    SELECT r INTO feld FROM haben_seal_refs(body, fmt.content_paths) r WHERE NOT EXISTS (SELECT 1 FROM seal_contents c WHERE c.sha256 = r) LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Das Dokument für % % verweist auf den Inhalt %, der nicht in seal_contents liegt', kind, rid, left(feld, 64)
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  INSERT INTO seals (table_name, row_id, columns, format, digest, genesis, created_at)
  VALUES (kind, rid, NULL, fmt.format, encode(sha256(convert_to(body, 'UTF8')), 'hex'), false, now())
  RETURNING id INTO seal;
  INSERT INTO seal_documents (seal_id, body) VALUES (seal, body);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION haben_seal() FROM PUBLIC;
--> statement-breakpoint
-- Formate gegen die Kette: Ein Format gilt nur so, wie es im Audit-Log steht; sonst ließe sich an den Triggern vorbei die
-- Dokumentfunktion austauschen oder eine Art aus der Prüfung nehmen. Dazu Siegel, deren Format es nicht gibt.
CREATE FUNCTION haben_seal_format_problems(max_rows integer)
RETURNS TABLE (art text, tabelle text, zeile text, seq bigint, befund text)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY
  SELECT 'siegel'::text, coalesce(f.table_name, a.new_value ->> 'table_name'), NULL::text, a.seq,
    CASE
      WHEN f.table_name IS NULL THEN 'Angemeldetes Format fehlt in seal_formats'
      WHEN a.id IS NULL THEN 'Format fehlt im Audit-Log'
      ELSE 'Format weicht vom Eintrag im Audit-Log ab'
    END
    FROM seal_formats f
    FULL JOIN (SELECT * FROM audit_log l WHERE l.table_name = 'seal_formats' AND l.action = 'INSERT') a
      ON a.new_value ->> 'table_name' = f.table_name AND a.new_value ->> 'format' = f.format::text
   WHERE f.table_name IS NULL OR a.id IS NULL OR a.new_value ->> 'builder' IS DISTINCT FROM f.builder
      OR a.new_value -> 'content_paths' IS DISTINCT FROM to_jsonb(f.content_paths)
      OR a.new_value -> 'new_fields' IS DISTINCT FROM f.new_fields
   ORDER BY 2, 4
   LIMIT max_rows;

  RETURN QUERY
  SELECT 'siegel'::text, s.table_name, s.row_id::text, NULL::bigint, 'Format des Siegels ist nicht angemeldet'::text
    FROM seals s
   WHERE NOT EXISTS (SELECT 1 FROM seal_formats f WHERE f.table_name = s.table_name AND f.format = s.format)
   ORDER BY s.id
   LIMIT max_rows;
END;
$$;
--> statement-breakpoint
-- Siegel einer Art und eines Formats: das Siegel gegen sein Dokument (ohne Blick auf die Tabellen; bei Format 0 mit den
-- Inhalten wieder eingesetzt), die Inhalte, auf die es verweist, dann die Tabellen gegen das Dokument (abgleich). Fehlt die
-- Zeile oder ist ihre Festschreibung aufgehoben, steht nur das da; so behält ein Siegel aus dem Bestand, das schon vor der
-- Umstellung gebrochen war, denselben Befund. Bei Format 0 dazu, was das alte Siegel nicht abdeckt (haben_seal_uncovered),
-- mit dem Standardwert, wie ihn diese Migration eingefroren hat (haben_seal_legacy_defaults; bis 0353 aus dem Katalog);
-- lässt er sich nicht auswerten, ist das ein Befund an der Spalte (#1716).
CREATE FUNCTION haben_seal_problems(kind text, nr integer, builder text, paths jsonpath[], max_rows integer)
RETURNS TABLE (art text, tabelle text, zeile text, seq bigint, befund text)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  teile jsonb := CASE WHEN nr = 0 THEN coalesce(haben_seal_legacy_defaults() -> kind, '{}'::jsonb) ELSE '{}'::jsonb END;
  standard jsonb := '{}';
  unauswertbar text[] := '{}';
  v record;
  wert jsonb;
BEGIN
  FOR v IN SELECT DISTINCT p.key AS teil, c.key AS spalte, c.value #>> '{}' AS ausdruck
             FROM seals s
            CROSS JOIN LATERAL jsonb_each(teile) AS p
            CROSS JOIN LATERAL jsonb_each(p.value) AS c
            WHERE s.table_name = kind AND s.format = 0 AND jsonb_typeof(s.columns) = 'object' AND s.columns ? p.key
              AND NOT (s.columns -> p.key) ? c.key AND jsonb_typeof(c.value) = 'string'
            ORDER BY 1, 2 LOOP
    BEGIN
      EXECUTE format('SELECT to_jsonb(%s)', v.ausdruck) INTO wert;
    EXCEPTION WHEN OTHERS THEN
      RETURN QUERY SELECT 'sperre'::text, v.teil, NULL::text, NULL::bigint,
        format('Standardwert von %s.%s lässt sich nicht auswerten: %s', v.teil, v.spalte, SQLERRM);
      unauswertbar := unauswertbar || (v.teil || '.' || v.spalte);
      CONTINUE;
    END;
    IF wert IS NOT NULL THEN
      standard := standard || jsonb_build_object(v.teil || '.' || v.spalte, wert);
    END IF;
  END LOOP;

  -- Höchstens max_rows je Art von Befund: integrity.ts sagt „oder mehr“ je Art und Tabelle; eine gemeinsame Grenze für
  -- Siegel und Abgleich schnitte Befunde ab, ohne dass die Meldung es sagt
  RETURN QUERY
  SELECT b.art, kind, b.zeile, NULL::bigint, b.befund
    FROM (
  SELECT x.art, s.row_id::text AS zeile, x.befund, s.id AS siegel,
         row_number() OVER (PARTITION BY x.art ORDER BY s.id, x.befund) AS nr_je_art
    FROM seals s
    LEFT JOIN seal_documents d ON d.seal_id = s.id
    LEFT JOIN haben_seal_rows(kind) r ON r.id = s.row_id
   CROSS JOIN LATERAL (SELECT r.id IS NOT NULL AS da, coalesce(r.fest, false) AS fest,
                              CASE WHEN r.id IS NOT NULL OR nr = 0 THEN haben_seal_build(builder, s.row_id) END AS doc) z
   CROSS JOIN LATERAL (
     SELECT 'siegel'::text AS art, 'Versiegelter Datensatz fehlt'::text AS befund WHERE NOT z.da
     UNION ALL
     SELECT 'siegel', 'Festschreibung aufgehoben' WHERE z.da AND NOT z.fest
     UNION ALL
     SELECT 'siegel', 'Dokument zum Siegel fehlt' WHERE z.fest AND d.seal_id IS NULL
     UNION ALL
     SELECT 'siegel', 'Inhalt passt nicht zum Siegel' WHERE z.fest AND d.seal_id IS NOT NULL
        AND encode(sha256(convert_to(CASE WHEN nr = 0 THEN haben_seal_hashed(d.body, paths) ELSE d.body END, 'UTF8')), 'hex')
            IS DISTINCT FROM s.digest
     UNION ALL
     SELECT 'siegel', 'Inhalt zum Dokument fehlt' WHERE z.fest AND d.seal_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM haben_seal_refs(d.body, paths) q WHERE NOT EXISTS (SELECT 1 FROM seal_contents c WHERE c.sha256 = q))
     UNION ALL
     SELECT 'abgleich', 'Tabellen weichen vom Dokument ab' WHERE z.fest AND d.seal_id IS NOT NULL
        AND NOT haben_seal_matches(d.body, z.doc, nr, s.columns)
     UNION ALL
     SELECT 'siegel', u.u FROM haben_seal_uncovered(z.doc, s.columns, teile, standard, unauswertbar) AS u(u) WHERE nr = 0
   ) x
   WHERE s.table_name = kind AND s.format = nr
    ) b
   WHERE b.nr_je_art <= max_rows
   ORDER BY b.siegel, b.art DESC, b.befund;
END;
$$;
--> statement-breakpoint
-- Was ein Format nicht liest, weil es erst ein späteres liest (seal_formats.new_fields): An den Zeilen seiner Siegel bleibt
-- so ein Feld NULL oder beim Wert, den das spätere Format beim Anlegen festgehalten hat, eine spätere Kindtabelle ohne Zeile.
-- Gelesen wird über die Dokumentfunktion des späteren Formats, mit ihrer Zuordnung der Kindzeilen und ihren Schlüsseln.
CREATE FUNCTION haben_seal_later_problems(kind text, nr integer, max_rows integer)
RETURNS TABLE (art text, tabelle text, zeile text, seq bigint, befund text)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT DISTINCT 'siegel'::text, kind, s.row_id::text, NULL::bigint, b.befund
    FROM seals s
    JOIN seal_formats l ON l.table_name = kind AND l.format > nr AND jsonb_array_length(l.new_fields) > 0
   -- Fehlt die Dokumentfunktion des späteren Formats, meldet das dessen eigener Durchlauf; die übrigen Siegel prüft die
   -- Prüfung weiter (Review #3096)
   CROSS JOIN LATERAL (SELECT CASE WHEN to_regprocedure(format('public.%I(uuid)', l.builder)) IS NOT NULL
                                   THEN haben_seal_build(l.builder, s.row_id) END AS doc) z
   CROSS JOIN LATERAL jsonb_array_elements(l.new_fields) AS e(e)
   CROSS JOIN LATERAL (
     SELECT format('Zeile in %s eingefügt, die das Siegel nicht abdeckt', e.e ->> 'teil') AS befund
      WHERE e.e ? 'leer' AND jsonb_typeof(z.doc -> (e.e ->> 'teil')) = 'array' AND jsonb_array_length(z.doc -> (e.e ->> 'teil')) > 0
     UNION ALL
     SELECT format('Spalte %s.%s geändert, die das Siegel nicht abdeckt', e.e ->> 'tabelle', e.e ->> 'feld')
      WHERE e.e ? 'feld' AND EXISTS (
        SELECT 1
          FROM jsonb_array_elements(CASE WHEN NOT e.e ? 'teil' THEN jsonb_build_array(z.doc)
                                         WHEN jsonb_typeof(z.doc -> (e.e ->> 'teil')) = 'array' THEN z.doc -> (e.e ->> 'teil')
                                         WHEN jsonb_typeof(z.doc -> (e.e ->> 'teil')) = 'object' THEN jsonb_build_array(z.doc -> (e.e ->> 'teil'))
                                         ELSE '[]'::jsonb END) AS x(x)
         WHERE nullif(x.x -> (e.e ->> 'feld'), 'null'::jsonb) IS NOT NULL
           AND x.x -> (e.e ->> 'feld') IS DISTINCT FROM e.e -> 'standard')
   ) b
   WHERE s.table_name = kind AND s.format = nr AND z.doc IS NOT NULL
   ORDER BY 3, 5
   LIMIT max_rows
$$;
--> statement-breakpoint
-- Alle Befunde, je Art höchstens max_rows (NULL: alle). art: kette (Audit-Log), kopf (Kopf der Kette), siegel (Siegel
-- gegen sein Dokument, Formate, Siegel gegen die Kette), abgleich (Tabellen gegen das Dokument), sperre. Kette, Kopf und
-- der Abgleich der nur anhängbaren Tabellen wie in 0353; neu sind Formate, Dokumente und der Abgleich.
CREATE OR REPLACE FUNCTION haben_integrity_problems(max_rows integer DEFAULT 100)
RETURNS TABLE (art text, tabelle text, zeile text, seq bigint, befund text)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  k record;
BEGIN
  max_rows := coalesce(max_rows, 2147483647);
  RETURN QUERY
  SELECT 'kette'::text, 'audit_log'::text, c.id::text, c.seq,
    CASE
      WHEN c.seq <> coalesce(c.before_seq, 0) + 1 THEN format('Lücke: auf Eintrag %s folgt %s', coalesce(c.before_seq, 0), c.seq)
      WHEN c.prev_hash IS DISTINCT FROM coalesce(c.before_hash, haben_audit_genesis()) THEN 'Verweis auf den Vorgänger passt nicht'
      ELSE 'Inhalt passt nicht zum Hash'
    END
  FROM (
    SELECT a.id, a.seq, a.prev_hash, a.row_hash, haben_audit_hash(a.prev_hash, a) AS calc,
           lag(a.seq) OVER w AS before_seq, lag(a.row_hash) OVER w AS before_hash
      FROM audit_log a
    WINDOW w AS (ORDER BY a.seq)
  ) c
  WHERE c.seq <> coalesce(c.before_seq, 0) + 1
     OR c.prev_hash IS DISTINCT FROM coalesce(c.before_hash, haben_audit_genesis())
     OR c.row_hash IS DISTINCT FROM c.calc
  ORDER BY c.seq
  LIMIT max_rows;

  RETURN QUERY
  SELECT 'kopf'::text, 'audit_chain'::text, NULL::text, h.seq,
    CASE
      WHEN h.id IS NULL THEN 'Kopf der Kette fehlt'
      WHEN last.seq IS DISTINCT FROM h.seq THEN format('Kopf steht bei %s, das Audit-Log endet bei %s', h.seq, last.seq)
      ELSE 'Kopf passt nicht zum letzten Eintrag'
    END
  FROM (SELECT 1) one
  LEFT JOIN audit_chain h ON true
  LEFT JOIN LATERAL (SELECT a.seq, a.row_hash FROM audit_log a ORDER BY a.seq DESC LIMIT 1) last ON true
  WHERE h.id IS NULL OR last.seq IS DISTINCT FROM h.seq OR last.row_hash IS DISTINCT FROM h.hash;

  RETURN QUERY SELECT * FROM haben_seal_format_problems(max_rows);

  FOR k IN
    SELECT f.table_name AS kind, f.format AS nr, f.builder, f.content_paths AS paths,
           f.format = max(f.format) OVER (PARTITION BY f.table_name) AS newest
      FROM seal_formats f
     ORDER BY f.table_name, f.format
  LOOP
    IF to_regprocedure(format('public.%I(uuid)', k.builder)) IS NULL THEN
      RETURN QUERY SELECT 'siegel'::text, k.kind, NULL::text, NULL::bigint, format('Dokumentfunktion %s fehlt', k.builder);
      CONTINUE;
    END IF;
    -- Mit dem Rumpf als Text neu angelegt, folgte sie keinem Umbenennen mehr, und die nächste Schemaänderung bräche die
    -- Prüfung ab
    IF (SELECT f.prosqlbody IS NULL FROM pg_proc f WHERE f.oid = to_regprocedure(format('public.%I(uuid)', k.builder))) THEN
      RETURN QUERY SELECT 'siegel'::text, k.kind, NULL::text, NULL::bigint, format('Dokumentfunktion %s ist nicht mit BEGIN ATOMIC angelegt', k.builder);
    END IF;
    RETURN QUERY SELECT * FROM haben_seal_problems(k.kind, k.nr, k.builder, k.paths, max_rows);
    IF NOT k.newest THEN
      RETURN QUERY SELECT * FROM haben_seal_later_problems(k.kind, k.nr, max_rows);
      CONTINUE;
    END IF;
    RETURN QUERY
    SELECT 'siegel'::text, k.kind, r.id::text, NULL::bigint, 'Festgeschrieben, aber ohne Siegel'::text
      FROM haben_seal_rows(k.kind) r
     WHERE r.fest AND NOT EXISTS (SELECT 1 FROM seals s WHERE s.table_name = k.kind AND s.row_id = r.id)
     ORDER BY r.id
     LIMIT max_rows;
  END LOOP;

  RETURN QUERY SELECT * FROM haben_append_only_problems(max_rows);

  -- Jedes Siegel aus der Kette gibt es noch: Wer einen festgeschriebenen Datensatz samt Siegel löscht, hinterlässt keine
  -- Zeile, von der die Prüfungen oben ausgehen. Der Eintrag des Siegels im Audit-Log bleibt aber stehen; ihn zu löschen reißt
  -- eine Lücke in die Kette. Höchstens max_rows je Tabelle: integrity.ts meldet „oder mehr“ je Art und Tabelle.
  RETURN QUERY
  SELECT 'siegel'::text, x.siegel_tabelle, x.siegel_zeile, x.eintrag, 'Siegel fehlt, steht aber im Audit-Log'::text
    FROM (SELECT a.new_value ->> 'table_name' AS siegel_tabelle, a.new_value ->> 'row_id' AS siegel_zeile, a.seq AS eintrag,
                 row_number() OVER (PARTITION BY a.new_value ->> 'table_name' ORDER BY a.seq) AS nr
            FROM audit_log a
           WHERE a.table_name = 'seals' AND a.action = 'INSERT'
             AND NOT EXISTS (SELECT 1 FROM seals s WHERE s.id::text = a.row_id)) x
   WHERE x.nr <= max_rows
   ORDER BY x.eintrag;

  -- Ein Siegel gilt nur so, wie es in der Kette steht. Einträge aus der Zeit vor den Dokumenten nennen kein Format: Format 0.
  RETURN QUERY
  SELECT 'siegel'::text, x.siegel_tabelle, x.siegel_zeile, x.eintrag, x.meldung
    FROM (SELECT s.id AS siegel, s.table_name AS siegel_tabelle, s.row_id::text AS siegel_zeile, a.seq AS eintrag,
                 CASE WHEN a.id IS NULL THEN 'Siegel fehlt im Audit-Log' ELSE 'Siegel weicht vom Eintrag im Audit-Log ab' END AS meldung,
                 row_number() OVER (PARTITION BY s.table_name ORDER BY s.id) AS nr
            FROM seals s
            LEFT JOIN audit_log a ON a.table_name = 'seals' AND a.row_id = s.id::text AND a.action = 'INSERT'
           WHERE a.id IS NULL
              OR a.new_value ->> 'digest' IS DISTINCT FROM s.digest
              OR coalesce(a.new_value ->> 'format', '0') IS DISTINCT FROM s.format::text
              OR a.new_value -> 'columns' IS DISTINCT FROM to_jsonb(s) -> 'columns'
              OR a.new_value ->> 'row_id' IS DISTINCT FROM s.row_id::text
              OR a.new_value ->> 'table_name' IS DISTINCT FROM s.table_name) x
   WHERE x.nr <= max_rows
   ORDER BY x.siegel;
END;
$$;
--> statement-breakpoint
-- Je Art: Format 0 für den Bestand mit seinen Dokumenten, Format 1 für neue Siegel. Die Beschreibungen folgen
-- haben_seal_columns und haben_seal_digest (0353, 0407): Kindtabellen mit ihrer Spalte zum Datensatz und der Reihenfolge der
-- Zeilen, beim Angebot ohne die Spalten, die nach dem Festschreiben änderbar bleiben (haben_reject_locked_quote, 0044), bei
-- der Anlage nur die Spalten, die ab der ersten Buchung fest sind (haben_reject_booked_asset, 0407), bei der AfA die Werte
-- der Anlage bis zu ihrem Jahr.
-- Der Text eines alten Siegels entsteht wie sein Hash damals: das Dokument von Format 0, beschränkt auf die Teile und
-- Spalten des Siegels (haben_seal_legacy). PDFs daraus liegen danach ein zweites Mal vor, in seal_contents.
DO $$
DECLARE
  kinder jsonb := '[]';
  arten jsonb := jsonb_build_array(
    jsonb_build_object('art', 'journal_entries', 'tabelle', 'journal_entries', 'teile', jsonb_build_array(
      jsonb_build_object('tabelle', 'journal_lines', 'fk', 'entry_id', 'reihenfolge', jsonb_build_array('id')))),
    jsonb_build_object('art', 'invoices', 'tabelle', 'invoices', 'teile', jsonb_build_array(
      jsonb_build_object('tabelle', 'invoice_lines', 'fk', 'invoice_id', 'reihenfolge', jsonb_build_array('id')),
      jsonb_build_object('tabelle', 'invoice_taxes', 'fk', 'invoice_id', 'reihenfolge', jsonb_build_array('rate')),
      jsonb_build_object('tabelle', 'invoice_attachments', 'fk', 'invoice_id', 'reihenfolge', jsonb_build_array('id')))),
    jsonb_build_object('art', 'documents', 'tabelle', 'documents', 'teile', jsonb_build_array(
      jsonb_build_object('tabelle', 'document_amounts', 'fk', 'document_id', 'reihenfolge', jsonb_build_array('id')),
      jsonb_build_object('tabelle', 'document_splits', 'fk', 'document_id', 'reihenfolge', jsonb_build_array('position')))),
    jsonb_build_object('art', 'vat_returns', 'tabelle', 'vat_returns', 'teile', jsonb_build_array(
      jsonb_build_object('tabelle', 'vat_return_filings', 'fk', 'vat_return_id', 'reihenfolge', jsonb_build_array('id')))),
    jsonb_build_object('art', 'cash_entries', 'tabelle', 'cash_entries'),
    jsonb_build_object('art', 'allocations', 'tabelle', 'allocations'),
    jsonb_build_object('art', 'pauschalen', 'tabelle', 'pauschalen'),
    -- Die Spalte special_depreciation erzwingt keine Form: Ist sie keine Liste oder ein Eintrag ohne Jahr als Zahl, geht sie
    -- ganz bzw. der Eintrag ein, wie in haben_seal_digest (#1716)
    jsonb_build_object('art', 'asset_depreciations', 'tabelle', 'asset_depreciations', 'zusatz', jsonb_build_object('assets', $s$
      SELECT jsonb_build_object(
               'special_depreciation', CASE WHEN jsonb_typeof(a.special_depreciation) = 'array' THEN
                 (SELECT coalesce(jsonb_agg(e ORDER BY e), '[]'::jsonb)
                    FROM jsonb_array_elements(a.special_depreciation) e
                   WHERE CASE WHEN coalesce(e ->> 'year', '') ~ '^[0-9]{1,4}$' THEN (e ->> 'year')::integer <= d.year ELSE true END)
                 ELSE a.special_depreciation END,
               'disposal_date', CASE WHEN extract(year FROM a.disposal_date) <= d.year THEN a.disposal_date END,
               'disposal_withdrawal', CASE WHEN extract(year FROM a.disposal_date) <= d.year THEN a.disposal_withdrawal END,
               'linear_from_year', CASE WHEN a.linear_from_year <= d.year THEN a.linear_from_year END)
        FROM asset_depreciations d JOIN assets a ON a.id = d.asset_id WHERE d.id = $1$s$)),
    jsonb_build_object('art', 'document_cancellations', 'tabelle', 'document_cancellations'),
    jsonb_build_object('art', 'payslips', 'tabelle', 'payslips'),
    jsonb_build_object('art', 'payslip_cancellations', 'tabelle', 'payslip_cancellations'),
    jsonb_build_object('art', 'quotes', 'tabelle', 'quotes', 'ohne', jsonb_build_array('decision', 'decided_at', 'invoice_id', 'updated_at'),
      'teile', jsonb_build_array(
        jsonb_build_object('tabelle', 'quote_lines', 'fk', 'quote_id', 'reihenfolge', jsonb_build_array('id')),
        jsonb_build_object('tabelle', 'quote_attachments', 'fk', 'quote_id', 'reihenfolge', jsonb_build_array('id')))),
    jsonb_build_object('art', 'assets', 'tabelle', 'assets', 'spalten', jsonb_build_array('id', 'kind', 'method', 'account',
      'acquisition_date', 'cost', 'useful_life_months', 'document_id', 'opening_date', 'opening_book_value', 'opening_entry_id',
      'private_use', 'degressive_rate', 'memo_value', 'kost1_id', 'kost2_id')));
  spec jsonb;
  kind text;
  rel regclass;
  fn text;
  feld text;
  standards jsonb := '{}';
  anzahl bigint := 0;
  n bigint;
BEGIN
  FOR spec IN SELECT e FROM jsonb_array_elements(arten) AS e LOOP
    kind := spec ->> 'art';
    rel := (spec ->> 'tabelle')::regclass;
    fn := format('haben_doc_%s_0', kind);
    EXECUTE haben_seal_builder_sql(fn, spec, true);
    INSERT INTO seal_formats (table_name, format, builder, content_paths) VALUES (kind, 0, fn, haben_seal_paths(rel, spec, kind));
    FOR feld IN SELECT a.attname FROM pg_attribute a
                 WHERE a.attrelid = rel AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'bytea'::regtype
                 ORDER BY a.attnum LOOP
      EXECUTE format($q$
        INSERT INTO seal_contents (content)
        SELECT t.%1$I FROM %2$s t JOIN seals s ON s.row_id = t.id AND s.table_name = %3$L
         WHERE t.%1$I IS NOT NULL AND s.columns -> %3$L ? %1$L
        ON CONFLICT DO NOTHING
      $q$, feld, rel, kind);
    END LOOP;
    INSERT INTO seal_documents (seal_id, body)
    SELECT s.id, haben_seal_legacy(haben_seal_build(fn, s.row_id), s.columns)::text
      FROM seals s
     WHERE s.table_name = kind
     ORDER BY s.id;
    GET DIAGNOSTICS n = ROW_COUNT;
    anzahl := anzahl + n;
    -- Spalten je Teil von Format 0 mit ihrem Standardwert als Ausdruck, für die Prüfung, was ein altes Siegel nicht abdeckt.
    -- Der Zusatz der AfA ist kein Teil mit Spalten; ein älteres Siegel ohne ihn deckt die Werte nicht ab (wie in 0353).
    standards := standards || jsonb_build_object(kind, (
      SELECT jsonb_object_agg(t.name, (
               SELECT coalesce(jsonb_object_agg(a.attname, CASE WHEN d.adbin IS NOT NULL
                        THEN to_jsonb(format('(%s)::%s', pg_get_expr(d.adbin, d.adrelid), format_type(a.atttypid, a.atttypmod))) END), '{}'::jsonb)
                 FROM pg_attribute a
                 LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
                WHERE a.attrelid = t.rel AND a.attnum > 0 AND NOT a.attisdropped
                  AND (NOT t.spec ? 'spalten' OR t.spec -> 'spalten' ? a.attname::text)
                  AND NOT coalesce(t.spec -> 'ohne', '[]'::jsonb) ? a.attname::text))
        FROM (SELECT kind AS name, rel, spec
              UNION ALL
              SELECT e ->> 'tabelle', (e ->> 'tabelle')::regclass, e FROM jsonb_array_elements(coalesce(spec -> 'teile', '[]'::jsonb)) AS e) t));
    fn := format('haben_doc_%s_1', kind);
    EXECUTE haben_seal_builder_sql(fn, spec);
    PERFORM haben_seal_format(kind, fn, haben_seal_paths(rel, spec));
  END LOOP;
  EXECUTE format('CREATE FUNCTION haben_seal_legacy_defaults() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS %L',
    format('SELECT %L::jsonb', standards::text));
  -- Ohne Siegel im Bestand (neue Installation) gibt es nichts zu erklären
  IF anzahl > 0 THEN
  INSERT INTO audit_log (actor, table_name, row_id, action, old_value, new_value)
  VALUES ('system:migration', 'seal_documents', NULL, 'INSERT', NULL, jsonb_build_object('anzahl', anzahl, 'hinweis', format(
    'Siegel vom Schema gelöst (#2780): Zu %s Siegeln aus der Zeit davor liegt jetzt der Text, über den ihr Hash ging, als Format 0. '
    'Kein Siegel wurde neu ausgestellt. Passt ein Text nicht zu seinem Siegel, war das Siegel schon vorher gebrochen; der Text ist '
    'dann der Stand bei der Umstellung. Neue Siegel gehen über ein Dokument mit Format 1.', anzahl)));
  END IF;
END;
$$;
--> statement-breakpoint
-- Die Art steht ab jetzt im Argument des Siegel-Triggers (haben_seal oben); die Trigger bleiben sonst, wie sie sind. Die
-- Anlage versiegelt haben_seal selbst bei ihrer ersten Buchung, haben_seal_asset (0353) entfällt.
DO $$
DECLARE
  g record;
BEGIN
  FOR g IN SELECT c.relname, p.proname, pg_get_triggerdef(t.oid) AS def
             FROM pg_trigger t
             JOIN pg_class c ON c.oid = t.tgrelid
             JOIN pg_proc p ON p.oid = t.tgfoid
            WHERE p.proname IN ('haben_seal', 'haben_seal_asset') AND p.pronamespace = 'public'::regnamespace AND NOT t.tgisinternal
            ORDER BY c.relname, t.tgname LOOP
    EXECUTE replace(replace(g.def, 'CREATE TRIGGER ', 'CREATE OR REPLACE TRIGGER '), format('EXECUTE FUNCTION %s()', g.proname),
      format('EXECUTE FUNCTION haben_seal(%s)', CASE
        WHEN g.proname = 'haben_seal' THEN quote_literal(g.relname)
        WHEN g.relname = 'assets' THEN '''assets'', ''erste'''
        ELSE '''assets'', ''erste_afa''' END));
  END LOOP;
END;
$$;
--> statement-breakpoint
DROP FUNCTION haben_seal_asset();
--> statement-breakpoint
SELECT haben_migration_check();
