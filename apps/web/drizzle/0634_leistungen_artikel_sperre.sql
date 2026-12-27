-- #2920: Artikel, abgerechneter Preis und Positionstext stehen mit unter der Sperre abgerechneter Leistungen (GoBD)
CREATE OR REPLACE FUNCTION haben_reject_billed_service_entry() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  aktiv boolean;
BEGIN
  IF OLD.invoice_id IS NOT NULL THEN
    SELECT i.locked_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM invoices s WHERE s.kind = 'storno' AND s.status = 'final' AND s.corrects_id = i.id)
      INTO aktiv
      FROM invoices i WHERE i.id = OLD.invoice_id;
    IF COALESCE(aktiv, false) THEN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Leistung % ist auf einer festgeschriebenen Rechnung abgerechnet und lässt sich nicht löschen', OLD.id
          USING ERRCODE = 'check_violation';
      END IF;
      IF (NEW.contact_id, NEW.worked_on, NEW.minutes, NEW.start_minute, NEW.end_minute, NEW.billable_minutes, NEW.hourly_rate_cents, NEW.article_id, NEW.billed_rate_cents, NEW.billed_description, NEW.non_billable, NEW.description, NEW.project, NEW.invoice_id, NEW.external_source, NEW.external_id)
         IS DISTINCT FROM
         (OLD.contact_id, OLD.worked_on, OLD.minutes, OLD.start_minute, OLD.end_minute, OLD.billable_minutes, OLD.hourly_rate_cents, OLD.article_id, OLD.billed_rate_cents, OLD.billed_description, OLD.non_billable, OLD.description, OLD.project, OLD.invoice_id, OLD.external_source, OLD.external_id) THEN
        RAISE EXCEPTION 'Leistung % ist auf einer festgeschriebenen Rechnung abgerechnet und unveränderlich', OLD.id
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
