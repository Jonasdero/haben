# Haben-Ergänzungen zu `beitrag-pruefen`

## Schritt 1 – Wollen wir das?

- **Nutzen gegen Last:** Lizenz passend zur AGPL-3.0, `package.json`, `bun.lock`, `trustedDependencies`, Sonderfälle in Buchung und Steuer, jährliche Wartung (Jahreswerte).
- **Bestehende Installationen:** Migration auf echten Beständen, festgeschriebene Jahre, Standardwerte; Schnittstellen: REST-API, MCP, Exporte, Belegvorlagen.
- **Sicherheit:** Routen ohne `authMiddleware`, Logs mit Belegdaten.

## Schritt 2 – Fachlich heikel & Quellen (`references/fachlich.md`)

- **Fachlich heikel:** alles, was beeinflussen kann, was gebucht, versteuert, an ELSTER oder die Sozialversicherung gemeldet, ausgewertet oder festgeschrieben wird (Konten, Buchungssätze, Steuersätze, Rundung, Ist/Soll, Fristen, Kennzahlen und XML für ELSTER, EÜR, Bilanz, E-Bilanz, Lohn, AfA, DATEV-Export, Siegel, Sperren, Audit-Kette, Migrationen auf bestehenden Daten), dazu Buchungslogik in `bank`, `belege`, `rechnungen` und eine neue Version von `@speicherstadt/gobd-kern` in `apps/web/package.json`.
- **Primärquellen:** Gesetz (`gesetze-im-internet.de`), BMF-Schreiben, Formularanleitung, ERiC-Dokumentation, EN 16931/XRechnung, DATEV-Formatbeschreibung, SKR03/SKR04 im Stand aus `scripts/jahreswerte/datev.ts`. **Das Gesetz geht vor DATEV.**
- **Varianten & Gegenrechnen:** **SKR03 und SKR04**, **Ist und Soll**, **Einzelunternehmen und GmbH**, richtiges Jahr (Rechtsstand, Übergangsregeln); Randfälle z. B. Gutschrift, Jahreswechsel, Kleinunternehmer, Reverse Charge, Teilzahlung (Buchungssätze, Beträge in Cent, Kennzahlen, XML-Feld). Nicht Prüfbares als „braucht Steuerberatung“ markieren.
- **Konten im Buchungsjahr:** Ändert der PR ein bebuchtes Konto, muss das frühere mit seinem letzten Jahr in `KONTENAENDERUNGEN` (`packages/core/src/kontenaenderungen.ts`) stehen; überschriebene Nummern oder eigene Listen sind ein Befund (`docs/entwicklung.md`, Konventionen, „Geänderte Konten“).

## Schritt 3 & 4 – Architektur & Regeln (`references/regeln.md`)

- **Durchgereichte Props:** Reicht ein Aufrufer Werte aus dem Routen-Kontext oder dieselbe Liste mehrfach weiter? Benenne die Stelle, die die Werte selbst lesen kann, oder die zusammengehörigen Angaben nach [Konventionen](../../../docs/entwicklung.md#oberfläche-und-belegvorlagen).
- **Architektur:** `packages/core` für Fachlogik ohne Datenbank, Modul-Imports nur über `index.ts`; Baut der Diff etwas nach, wofür es ein Paket gibt (ELSTER-XML, PDF/E-Rechnung, Kontoauszug-Parser, Fachlogik ohne DB), statt das Paket zu erweitern (`docs/entwicklung.md`, „Jedes Paket ist die einzige Stelle für sein Thema“)?
- **Geld und Zahlen:** ganze Cent, Basispunkte, Tausendstel; keine `parseFloat`, `toFixed`, `Number(…)`, `/ 100` oder `* 1.19` an Beträgen.
- **GoBD:** keine bestehende Migration geändert (`git diff --name-status origin/main...pr-<nr> -- apps/web/drizzle`: nur `A`), `drizzle/meta/` nicht von Hand, keine Spalte einer versiegelten Tabelle umbenannt/gelöscht/neu berechnet, kein Trigger gelockert; neue Tabellen mit Audit-Trigger und wo nötig `TRUNCATE`-Trigger; Schreiben über `withActor`; Korrekturen als neue Datensätze; vorhandene GoBD-Bausteine nutzen (`grep` im Diff nach `audit_log`, `sha256`/`createHash`, neuen Trigger-Funktionen; `docs/entwicklung.md`, „GoBD-Bausteine gibt es einmal“).
- **Doku & Belegvorlagen:** neue Seiten mit `description:` und in `mkdocs.yml`; bei neuen Feldern der Belegvorlagen Feldvertrag und `bun scripts/feldvertrag/schreiben.ts` gelaufen, kein Feld einer veröffentlichten Version entfernt, umbenannt oder umgetypt.
- **`let` von Hand prüfen** (`docs/entwicklung.md`, Konventionen, „Funktional statt objektorientiert“), was `bun run lint` nicht sieht: jeden Ersatz, den die Konventionen dort ausschließen, jedes neue `// let: <Grund>` gegen den Maßstab dort und Zeilen in `.checks/let.txt`, die neu sind oder eine höhere Zahl haben (`git diff origin/main...pr-<nr> -- .checks/let.txt`). Erlaubt ist das nur für eine alte Stelle, die mit ihrem Code in eine andere Datei umgezogen ist; dort sinkt die Zahl um dieselbe.
- **Übrige Konventionen:** Geheimnisse nur in `ciphertext`, ERiC nur im Kindprozess, Server-Funktionen dünn.
- **Namen** (`docs/entwicklung.md`, Konventionen, „Namen“): Neue Namen in Haben besonders hier ansehen:
    - Spalten in `apps/web/src/server/db/schema.ts` und `auth-schema.ts`
    - Werte in `pgEnum(`, `enum: [`, `check(… in (…))` und `z.enum([`, dazu die Konstante hinter `enum: KONSTANTE` oder `z.enum(KONSTANTE)` (etwa `PRICE_MODES` in `packages/core`): Ein neuer Wert dort ändert Schema und REST-API, ohne dass diese Dateien im Diff stehen
    - REST-API unter `apps/web/src/server/modules/api/`
    - MCP-Werkzeuge in `apps/web/src/server/modules/mcp/` (`MCP_TOOLS` in `tools.ts`)
    - Feldvertrag in `packages/dokumente/src/layout-schema.ts`

  Schema, REST-API, MCP und Feldvertrag sind in Haben die Schnittstellen nach `references/regeln.md`, „Namen“. MCP hat anders als die REST-API keine Version: Ein umbenanntes Werkzeug bricht bestehende Aufrufe, der alte Name bliebe nur als zweiter Name.
- **Roadmap:** Ablehnungsgründe nach `docs/roadmap.md` („Bewusst nicht“).
