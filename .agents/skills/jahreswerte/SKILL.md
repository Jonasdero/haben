---
name: "jahreswerte"
description: "Amtliche Jahreswerte in Haben nachziehen (Lohnsteuer-PAP, Sozialversicherung, Auslandspauschalen der Verpflegung, E-Bilanz-Taxonomie, ERiC, Normen, SKR03/SKR04, Finanzamtsliste, Steuersätze nach § 12/§ 28 UStG). Wenn ein Issue mit dem Label jahreswerte offen ist oder ein Jahreswechsel-Test fehlschlägt."
---

# Jahreswerte nachziehen

Was der Workflow „Jahreswerte prüfen“ beobachtet und warum, steht in `docs/entwicklung.md` unter „Jahreswerte“; die Kennung im Titel des Issues (`[jahreswerte:pap-2027]`) sagt, welcher Abschnitt hier gilt. Jeder Wert kommt mit Primärquelle in Code und Commit-Nachricht (`docs/entwicklung.md`, Konventionen, „Quellen statt Gedächtnis“); was sich nicht belegen lässt, bleibt offen und das Jahr wird nicht freigegeben. Danach weiter nach Skill `beitrag`; der Pull Request ist fachlich heikel (`beitrag-pruefen`, Schritt 2).

## Lohnsteuer: PAP

Befunde `pap-<Jahr>`, `pap-<Jahr>-geaendert`, im Dezember `pap-<Jahr>-fehlt`. Ist bei `pap-<Jahr>-fehlt` nur ein Entwurf des BMF da, nichts nachziehen: Das Issue bleibt offen, bis der PAP beim BMF-Steuerrechner steht. Code in `packages/core/src/lohnsteuer/`.

1. Das PAP-XML vom [BMF-Steuerrechner](https://www.bmf-steuerrechner.de/) laden (`/javax.faces.resource/daten/xmls/Lohnsteuer<Jahr>.xml.xhtml`) und unverändert als `Lohnsteuer<Jahr>.xml` neben `pap.ts` legen.
2. Mit dem XML des Vorjahres vergleichen (`diff`). Ändern sich nur Zahlen, reicht `pap-<Jahr>.ts` nach dem Muster von `pap-2026.ts` mit Version, Stand und SHA-256 der Datei. Ändert sich der Ablauf einer Methode, die `pap.ts` überträgt (MPARA, MRE4JL, MRE4ABZ, MBERECH, MZTABFB, MLSTJAHR, UPEVP, MVSPKVPV, MVSPHB, UPMLST, MST5_6, UP5_6, UPTAB, MSOLZ, UPANTEIL), bekommt das neue Jahr eine eigene Übertragung; die alte bleibt für Korrekturen früherer Jahre.
3. Das Jahr in `PAP_JAHRE` in `index.ts` eintragen, Test nach dem Muster von `pap-2026.test.ts`, der jeden Wert mit dem XML abgleicht.
4. Prüffälle von der externen Schnittstelle des BMF-Steuerrechners (`/interface/<Jahr>Version1.xhtml?code=LSt<Jahr>ext`) abrufen, mindestens Steuerklassen I bis VI in allen Lohnzahlungszeiträumen, mit Kindern, privat versichert und ohne Rentenversicherungspflicht, als `packages/core/test-fixtures/lohnsteuer/bmf-<Jahr>.json`.

## Sozialversicherung

Befunde `sv-<Jahr>`, im Dezember `sv-<Jahr>-fehlt`. Ein Wert, der noch nicht bekannt gemacht ist (etwa der Faktor F), bleibt offen, und `SV_<Jahr>` kommt erst mit allen Werten. Code in `packages/core/src/sozialversicherung/`.

1. Die Werte sammeln, jeden mit Quelle: Sozialversicherungsrechengrößen-Verordnung (BBG KV/PV und RV/AV), Beitragssatz der Rentenversicherung, durchschnittlicher Zusatzbeitrag (BMG, Bundesanzeiger), Geringfügigkeitsgrenze und Faktor F (BMAS, Bundesanzeiger), Pflege- und Arbeitslosenversicherung, Insolvenzgeldumlage, Pauschalen und Umlagen der Minijob-Zentrale. Gesetze bei gesetze-im-internet.de, Bekanntmachungen im Bundesanzeiger, keine Ratgeber.
2. In `werte.ts` `SV_<Jahr>` nach dem Muster von `SV_2026` anlegen, mit Quelle je Wert, und in `SV_JAHRE` in `index.ts` eintragen. `werte.test.ts` prüft Quellen, Faktor F und den Abgleich mit dem PAP desselben Jahres.
3. Beispielrechnungen des Jahres als Tests (Beratungsblatt der TK zum Übergangsbereich, Häufige Fragen der Minijob-Zentrale), mit Quelle und Link am Erwartungswert.
4. Ändert sich eine Regel (Formel des Übergangsbereichs, Rundung, Pauschalen), bekommt das neue Jahr eine eigene Rechnung; die alte bleibt.

## ERiC heben

Befunde `eric`, `eric-<Version>-entfernt`.

1. Pakete unter `https://download.elster.de/download/eric/eric_<Hauptversion>/ERiC-<Version>-Linux-x86_64.jar`, die Dokumentation daneben als `ERiC-<Version>-Dokumentation.zip`. Ein `.x.1` im Herbst ist BETA (Senden nur mit Testmerker).
2. Neben dem bisherigen installieren: `ERIC_DIR=/var/tmp/eric-<Version> bun packages/elster/src/install-cli.ts --lizenz-akzeptiert <Version>`.
3. In der Dokumentation `ERiC-Releasenotes.pdf`, `Datenartversionmatrix.ods` und die Schemas unter `Datenarten/` lesen; `include/` mit der alten Version vergleichen (`diff -r`). Entfallene Datenart-Versionen und geänderte Signaturen in `packages/elster` anpassen, neue Jahre in `KAPESTA_JAHRE`, `LSTA_JAHRE`, `GEWST_JAHRE`, `KST_JAHRE`, `EBILANZ_TAXONOMIEN`, `LSTB_SCHNITTSTELLEN`. `lstb.test.ts` prüft die Nutzdaten von ElsterLohn gegen die Schemas, wenn `ERIC_DOKU` auf `Dokumentation` des entpackten Pakets zeigt (braucht `java`).
4. Die Tests mit dem neuen ERiC laufen lassen (`docs/entwicklung.md`, „Tests mit echtem ERiC“), auch die neuen Jahre in `eric-echt.test.ts`, und mit dem alten gegenprüfen.
5. `DEFAULT_ERIC_VERSION` in `packages/elster/src/install.ts` nur auf eine für Echtfälle freigegebene Version heben, nach einer geglückten Testübermittlung (die macht der Maintainer), und die Tabelle in `docs/einrichtung-elster.md` („Welche ERiC-Version“) nachziehen.

## Taxonomie der E-Bilanz

Kommt jährlich zum 1. April, bekannt im Juni, mit ERiC (Befund `eric`). Der Auszug in `packages/elster/src/ebilanz/taxonomie-<Version>.json` hält je Position Pflichtgrad, Summe mit Gewicht, Soll/Haben und Periodentyp.

1. Herunterladen von esteuer.de. Der Server liefert ein falsches Zwischenzertifikat; das richtige über die AIA-Adresse holen (`openssl x509 -noout -text`, „CA Issuers“), die TLS-Prüfung bleibt an:

   ```sh
   curl -sS -o r46.crt http://secure.globalsign.com/cacert/gsgccr46dvtlsca2025.crt
   openssl x509 -inform DER -in r46.crt -out r46.pem
   cat /etc/ssl/certs/ca-certificates.crt r46.pem > ca-esteuer.pem
   curl -sS --cacert ca-esteuer.pem -O https://www.esteuer.de/download/taxonomie_20260615/germany-gaap-taxonomy-v6.10-2026-04-01-xbrl.zip
   ```

2. Auszug erzeugen: `bun scripts/ebilanz/taxonomie.ts <Ordner>/de-gaap-ci-<Datum> packages/elster/src/ebilanz/taxonomie-<Version>.json`.
3. In `taxonomie.ts` eintragen, dort `ebilanzTaxonomie` (welches Wirtschaftsjahr, nach dem BMF-Schreiben zur Taxonomie) und `EBILANZ_TAXONOMIEN` in `packages/elster/src/xml.ts` ergänzen.
4. Tests mit ERiC; `zuordnung.test.ts` meldet Positionen der Kontenzuordnung, die es nicht mehr gibt oder die keine Blätter mehr sind. Prüfregeln: Technischer Leitfaden und Änderungsnachweis auf esteuer.de, ERiC-Releasenotes („Datenart Bilanz“), Beispiele unter `Datenarten/ElsterBilanz/Bilanz/Beispiele/Taxonomie_<Version>`.

## Normen

Befund `norm-<id>`. `scripts/jahreswerte/normen.json` nennt je Norm, wofür Haben sie braucht, und die Stellen im Code.

1. Die Änderung lesen: Fußnote und „Textnachweis“ der Seite nennen das ändernde Gesetz und ab wann es gilt. Bei 404 im Inhaltsverzeichnis des Gesetzes oder im Bundesgesetzblatt suchen und die neue Adresse eintragen.
2. Die genannten Stellen prüfen und anpassen.
3. Den Hash nachziehen, auch wenn sich in Haben nichts ändert, sonst bleibt der Befund. Der Befehl übernimmt die Hashes aller Normen; vorher darf kein anderer Befund zu einer Norm offen sein. Eine neue Norm kommt mit leerem `sha256` dazu und bekommt ihren Hash ebenso:

   ```sh
   bun scripts/jahreswerte/pruefen.ts --trocken --normen-schreiben
   ```

Befund `normen-unerreichbar` (Normen zwei Läufe hintereinander nicht abrufbar): Schritte in [references/normen-unerreichbar.md](references/normen-unerreichbar.md).

## Kontenrahmen

Befunde `datev-skr03`, `datev-skr04`. Widerspricht eine Kontenfunktion dem Gesetz, einer Kennzahl oder der Taxonomie, gilt die Norm. Die Regel für geänderte Konten steht in `docs/entwicklung.md`, Konventionen, „Geänderte Konten“.

1. Die Änderungen der Ausgabe bei DATEV lesen: „Kontenrahmenänderungen `<Vorjahr>/<Jahr>`“ (Wissensplattform; 2025/2026 ist Dok.-Nr. 0907108, 2026/2027 Dok.-Nr. 0907109; die Listen selbst sind dort als PDF je Kontenrahmen verlinkt) mit den Kürzeln N (neu), B (Beschriftung geändert), R+ (reserviert) und L (gelöscht), dazu „Optimierung und Bereinigung“ ([Dok.-Nr. 1029365](https://apps.datev.de/knowledge/help/documents/1029365)). Im Kontenrahmen selbst trägt ein für das Jahr neu eingeführtes Konto die Fußnote 1. Ab welchem Jahr ein einzelnes Konto gilt oder wegfällt, sagt seine Kontenerläuterung (Suche der Wissensplattform nach der Nummer). Die Seiten laden ihren Inhalt per JavaScript: im Browser lesen, ein einfacher Abruf sieht nur „Loading“.
2. Jede geänderte Nummer gegen `heuteBebuchteKonten` (`packages/core/src/own-accounts.ts`) und gegen `hgb.ts`, `kontenplan.ts`, `ebilanz.ts` halten, die Automatikkonten (AV, AM) und die Bereiche mit KU gegen `packages/import/src/datev-automatikkonten.ts`. Die Steuerschlüssel in `datev-steuerschluessel.ts` gegen die Steuerschlüssel-Tabelle von DATEV (Dok.-Nr. 0907055) halten.
3. Ein Konto, das Haben bebucht, bekommt eine neue Nummer oder wird reserviert: eine Zeile in `KONTENAENDERUNGEN` (`packages/core/src/kontenaenderungen.ts`) mit `heute`, `frueher` samt letztem Namen, `bisJahr` (das Jahr vor der Ausgabe) und der Fundstelle; dann das heutige Konto in der Tabelle des Moduls anheben. Die Nummer nie nur überschreiben und keine eigene Liste anlegen. `kontenaenderungen.test.ts` prüft jede Zeile von selbst; dazu je ein Fall für SKR03 und SKR04 mit einer Buchung im letzten alten und im ersten neuen Jahr (Vorlage `konten-buchungsjahr.test.ts`).
4. Meldet der Test, eine frühere Nummer sei heute anders belegt: DATEV hat sie neu vergeben. Dann braucht `heutigesKonto` das Buchungsjahr (`docs/adr/kontenrahmen-ausgaben.md`, Grenzen); nicht den Test anpassen.
5. Nur die Beschriftung ändert sich: den Namen nachziehen (`kontennamen.ts` oder die Namensliste des Moduls).
6. Doku: die Tabelle unter `docs/buchhaltung.md`, „Neue Ausgabe des Kontenrahmens“, und die Seite des Bereichs.
7. `HABEN_KONTENRAHMEN_STAND` in `scripts/jahreswerte/datev.ts` anheben, auch wenn sich für Haben nichts ändert, und die Quellenangaben („DATEV-Kontenrahmen 2026“) nachziehen.

Neu genutzte Nummern können mit bestehenden eigenen Konten kollidieren (Konvention [„Neue Systemkonten“](../../../docs/entwicklung.md#konventionen)).

## Finanzamtsliste

Befund `finanzaemter` (Finanzämter bei ELSTER neu, entfallen oder umbenannt): Schritte in [references/finanzamtsliste.md](references/finanzamtsliste.md).

## Auslandspauschalen

Befund `ausland-<Jahr>-fehlt` (Verpflegung im Ausland, BMF-Schreiben des Jahres): Schritte in [references/auslandspauschalen.md](references/auslandspauschalen.md).

## Steuersätze

Kein eigener Befund: Anlass ist ein Gesetz, das einen Satz nach § 12 UStG ändert oder befristet (wie § 28 UStG für das zweite Halbjahr 2020). Die Tabelle `TAX_RATE_TABLE` in `packages/core/src/tax-rate.ts` hält je Satz Art, Basispunkte, Gültigkeit nach dem Tag der Leistung (§ 27 Abs. 1 UStG) und Quelle; der Eingangsbeleg zeigt nur, was am Tag der Leistung galt (#696). Ausgangsrechnungen, Dauerbelege und Importe lesen sie noch nicht (#2171).

1. Die alte Zeile mit `bis` beenden, die neue mit `von` und Fundstelle im Bundesgesetzblatt anlegen; nie eine Zeile überschreiben, Belege früherer Leistungen brauchen sie.
2. Steuerschlüssel und Konto des neuen Satzes in `inputTaxCode` und `inputTaxAccount` (`packages/core/src/posting.ts`) festlegen, das Konto in `ACCOUNTS.vorsteuer` (`kontenplan.ts`) mit Namen in `EXTRA_NAMES` (`buchhaltung/journal.ts`), mit Quelle zu Konto und DATEV-Steuerschlüssel (für 2020: DATEV-Serviceinformation Dok.-Nr. 1018040, Konten nach Buchungsjahr: DATEV Dok.-Nr. 1029365 und `input-tax-2020.ts`). Jede Stelle, die einen Schlüssel kennt, nennt `git grep -n VSt16`: Kz 66, Sperre für Sachbuchungen, Verprobung, `satzZumSchluessel`, Gesamtumsatz und Datenimport; jede zieht mit.
3. Tests an den Grenzen (letzter alter, erster neuer Tag) in `tax-rate.test.ts` und `tax-rate-field.test.ts`, eine Buchung in SKR03 und SKR04 gegen Postgres (`average-tax-rate.test.ts`).
4. Den Durchschnittssatz nach § 24 UStG pflegt Haben nicht als Vorgabe: Er ist ein eigener Satz mit Bestätigung.

## Abschlussbericht

Issue, Pull Request, je Wert die Quelle, was offen blieb und warum. Der Workflow schließt keine Issues: Der Pull Request mit den Werten nennt neben `pap-<Jahr>` bzw. `sv-<Jahr>` auch das Issue `…-fehlt` mit `Umgesetzt #…`.
