# Finanzamtsliste nachziehen

Befund `finanzaemter`.

1. Die Datei neu erzeugen:

   ```sh
   curl -fsS --create-dirs -o .cache/Finanzamtsdaten.xlsx https://download.elster.de/download/schnittstellen/Finanzamtsdaten.xlsx
   bun scripts/finanzaemter/auszug.ts .cache/Finanzamtsdaten.xlsx packages/core/src/finanzaemter.json
   ```

2. Ein neues Finanzamt in Berlin (`11…`) in `berlinVerfahren` (`packages/core/src/steuernummer.ts`) Verfahren A oder B zuordnen, je Bezirk, wo ELSTER es so teilt ([„Prüfung der Steuer- und Steueridentifikationsnummer“](https://download.elster.de/download/schnittstellen/Pruefung_der_Steuer_und_Steueridentifikatsnummer.pdf), Abschnitt 7.2), mit einem Fall im Test „Berlin rechnet je Finanzamt und Bezirk“; ohne Eintrag prüft Haben nach Verfahren B. Ein entfallenes dort streichen.
3. `bun run test packages/core/src/steuernummer` laufen lassen. Nutzt ein Test oder eine E2E-Spec die Steuernummer eines entfallenen Finanzamts, eine Nummer eines bestehenden mit passender Prüfziffer nehmen.
4. Umbenannte und entfallene Finanzämter im Pull Request unter „## Für das Release“ nennen: Der neue Name ersetzt den alten beim nächsten Speichern der Firmendaten; eine neu eingegebene Steuernummer eines entfallenen nimmt Haben nicht mehr an.
