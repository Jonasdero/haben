# Haben-Ergänzungen zu `board-pflegen`

- **Maintainer & Links:** Maintainer-Login `firsttris`; „Bewusst nicht“ in `docs/roadmap.md#bewusst-nicht` bzw. `https://haben.app/roadmap.html#bewusst-nicht`.
- **Reihenfolge in „Geplant“:** zuerst Fehler bei Steuer und Buchung, dann kleine Wünsche aus dem Alltag, dann was Freiberuflern und kleinen GmbHs beim Buchen am meisten fehlt (`docs/roadmap.md`).
- **Wollen wir das? (Schritt 2):** Gehört es zur Buchhaltung von Freiberuflern und kleinen Betrieben, oder macht es Haben zu einem anderen Werkzeug (Warenwirtschaft, CRM, Versand, Projektverwaltung)? Gibt es das schon über die API, n8n oder eine bestehende Funktion? Im Zweifel aufnehmen, auch wenn ein Wunsch über das Nötigste hinausgeht.
- **Fachliche Prüfung (Schritt 2):** bei `steuer`-Issues und Fehlern bei Buchung oder Steuer die fachliche Aussage an der Primärquelle prüfen.
- **Labels:** Typ-Labels `fehler`, `wunsch`, `steuer`, `umzug`, `frage`, `technik`, `doku`; Themen-Labels `buchung`, `oberfläche`, `schnittstelle`, `jahreswerte`, `hosting`; `einstieg` nur ohne Steuer- oder GoBD-Feinheiten. Dem Maintainer vorbehalten: `rückmeldung`, `sammlung`, `verbesserung`.
- **Automatik:** Spaltennamen hängen an `scripts/board/regel.ts` und Workflow „Board“; beim Anlegen neuer Karten überschreibt der Workflow „Item added to project“ manchmal den Status; nach dem Release prüfen, dass Job `issues-schliessen` lief.
