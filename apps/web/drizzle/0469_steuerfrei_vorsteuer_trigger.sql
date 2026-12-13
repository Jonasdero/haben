-- #2883: Rechnungen über steuerfreie Umsätze mit Vorsteuerabzug nach § 4 Nr. 2 bis 7 UStG (Kz 43) brauchen beim
-- Festschreiben wie Ausfuhr und § 4 Nr. 8 ff. das Kennzeichen „leistung“ (0321, #1312). Die Funktion
-- haben_check_exempt_rule bleibt; nur die Bedingung der Trigger nimmt die neue Behandlung auf.
DROP TRIGGER invoices_exempt_rule ON invoices;
--> statement-breakpoint
CREATE TRIGGER invoices_exempt_rule BEFORE UPDATE OF locked_at ON invoices
  FOR EACH ROW WHEN (
    OLD.locked_at IS NULL AND NEW.locked_at IS NOT NULL AND NEW.kind = 'rechnung'
    AND NEW.tax_treatment IN ('steuerfrei', 'ausfuhr', 'steuerfrei_vorsteuer') AND NEW.lexoffice_voucher_id IS NULL
  ) EXECUTE FUNCTION haben_check_exempt_rule();
--> statement-breakpoint
DROP TRIGGER invoices_exempt_rule_insert ON invoices;
--> statement-breakpoint
CREATE TRIGGER invoices_exempt_rule_insert BEFORE INSERT ON invoices
  FOR EACH ROW WHEN (
    NEW.locked_at IS NOT NULL AND NEW.kind = 'rechnung'
    AND NEW.tax_treatment IN ('steuerfrei', 'ausfuhr', 'steuerfrei_vorsteuer') AND NEW.lexoffice_voucher_id IS NULL
  ) EXECUTE FUNCTION haben_check_exempt_rule();
