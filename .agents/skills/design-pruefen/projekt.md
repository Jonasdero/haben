# Haben-Ergänzungen zu `design-pruefen`

- **Gestaltungsregeln & Barrierefreiheit (Schritt 0):** `DESIGN.md` im Wurzelverzeichnis und zusätzlich `docs/barrierefreiheit.md` (Tastatur und Screenreader). Haben läuft im Betriebsmodus **Operate** (Arbeitswerkzeug: Präzision, Scanbarkeit, Ruhe).
- **Projektbezogene Personas für Sicht A:** Freiberufler, der abends Belege und Bank abarbeitet; Geschäftsführerin einer kleinen GmbH vor dem Jahresabschluss; Steuerberatung, die den DATEV-Export prüft.
- **Visuelle Wahrheit & Prüfwerkzeuge (Schritt 0):** Doku-Screenshots `docs/screenshot-*.png` (hell und `-dunkel`) oder laufende App nach Skill `pr-screenshots` (Modus über `localStorage` `haben-modus`, Desktop 1280 und Handy 375 × 812, nur Testdaten). Für Sicht B die axe-core-Prüfungen in `apps/web/e2e/barrierefreiheit.spec.ts` und übrige E2E-Tests mitnehmen.
- **Haben-Vorgaben für Sicht B (`references/audit-und-guidelines.md`):**
  - **Forms:** Feldnamen als `<label>` mit `htmlFor` über `Field`, nie umschließend, der Name mehrerer Eingaben als `<legend>` über `FieldGroup`; Checkbox/Radio als `label.checkbox` mit der ganzen Zeile als Klickfläche (`DESIGN.md`, Felder).
  - **Typography:** Ladezustände enden mit Leerzeichen und `…` („Lädt …“, „Datei wird gelesen …“).
  - **Navigation & State:** Löschen von Gespeichertem und Unumkehrbares immer über `ConfirmDialog`; ohne Rückfrage bleiben nur Umkehrbares und das Entfernen einer Zeile aus einem ungespeicherten Formular (`DESIGN.md`, Reihenfolge der Knöpfe und Rückfragen).
  - **RTL:** entfällt (Haben ist deutschsprachig, kein `dir="rtl"`).
