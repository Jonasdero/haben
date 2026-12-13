-- Die Triggerfunktionen mit den Rechten des Eigentümers (0455) darf nur er ausführen. EXECUTE bekommt PUBLIC beim Anlegen
-- jeder Funktion; damit hängte jede Rolle sie an eine eigene Tabelle und schriebe ins Audit-Log oder in die Siegel.
-- grantApplicationAccess (roles.ts) entzieht es nur bei getrennten Rollen, die Prüfung der Sperren aus gobd-kern meldet es
-- ab 0.4 auf jeder Instanz. Trigger feuern ohne EXECUTE; geprüft wird es nur bei CREATE TRIGGER, das die Migration als
-- Eigentümer ausführt. https://www.postgresql.org/docs/18/sql-createtrigger.html
REVOKE EXECUTE ON FUNCTION haben_audit() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION haben_audit_chain_head() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION haben_seal() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION haben_seal_asset() FROM PUBLIC;
