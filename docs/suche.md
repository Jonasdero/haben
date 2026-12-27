---
title: "Suchen in Haben: Schnellsuche mit Strg+K"
description: >-
  Die Schnellsuche findet Seiten, Kontakte, Rechnungen, Belege, Bankumsätze, Buchungen und weitere
  Bereiche von jeder Seite aus, auch nach Betrag und Datum.
---

# Suchen

Die Schnellsuche findet von jeder Seite aus Seiten, Einstellungen und Einträge von Kontakten, Rechnungen und Belegen über Bankumsätze und Buchungen bis zu Meldungen und dem Umzugsarchiv. Formulare wie **Neue Rechnung** öffnet sie über [Aktionen](#aktionen).

## Öffnen

- **Tastatur:** `Strg+K` (am Mac `⌘+K`) oder `/` außerhalb von Eingabefeldern. Ist gerade ein anderer Dialog offen, öffnet sie nicht.
- **Desktop:** der Knopf **Suche** in der Navigation unter dem Firmennamen.
- **Handy:** die Lupe links neben **Menü**. Die Suche füllt dann den Bildschirm, **Abbrechen** schließt sie.

Mit `Pfeil hoch` und `runter` wählst du einen Treffer, `Enter` öffnet ihn, `Esc` schließt die Suche (weitere Kürzel unter [Barrierefreiheit und Tastatur](barrierefreiheit.md)).

## Was sie findet

Seiten erscheinen sofort, Daten ab zwei Zeichen. Je Bereich stehen bis zu fünf Treffer, eine genau passende Nummer zuerst. Bei Kontakten, Rechnungen, Angeboten, Belegen und Bankumsätzen öffnet **Alle anzeigen** die Liste mit demselben Suchbegriff, bei Bankumsätzen über [alle Konten](bank.md#umsatzliste). Den Zustand zeigt ein Treffer so wie seine Seite. Umlaute findet die Suche auch ohne Akzent oder Punkte („Muller“ findet „Müller“).

| Gruppe | Gesucht wird in |
| --- | --- |
| Seiten | Name der Seite und ihrer Gruppe, auch die Bereiche der Einstellungen (mit Untertext und Fachwörtern wie ERiC, DATEV, MCP oder Handelsregister), die Seiten unter Auswertungen (BWA, Kunden, Liquidität, Planung, Verträge, Vorprüfung, auch über „Mindestbestand“ oder „Fixkosten“) und [eigene Seiten](eigene-seiten.md), ohne [ausgeblendete Menüpunkte](einrichtung.md#bereiche-ausblenden) |
| Kontakte, ohne archivierte | Name, Kunden- und Lieferantennummer, E-Mail, Ort, USt-IdNr. und Name und E-Mail der Ansprechpartner (in der Vergleichsform, siehe unten), DATEV-Debitor und -Kreditor, Ende der IBAN ab vier Ziffern; Text der [Notizen](kontakte.md#notizen) |
| Rechnungen | Nummer, Kunde, Bestellnummer, eigene Auftragsnummer, Betrag, Datum; Positionen (Bezeichnung, Beschreibung, Artikelnummer), Einleitung, Hinweis, Lieferscheinnummer, Text im Original-PDF bei [Fremdrechnungen](rechnungen.md#rechnungen-aus-einem-fremdsystem) und [Rechnungen aus dem Umzug](umzug.md#schritt-3-offene-posten-übernehmen) |
| Angebote | Nummer, Kunde, Betrag, Datum; Positionen, Einleitung, Hinweis |
| [Lieferscheine](angebote.md#lieferscheine) | Nummer, Kunde, Nummer der Auftragsbestätigung, Datum; nur festgeschriebene |
| Belege | Lieferant, Rechnungsnummer, Dateiname, Betrag, Datum; Notiz, Beschreibung der Positionen aus [E-Rechnung](belege.md#e-rechnungen) oder [KI-Auslesung](belege.md#ki-auslesung), Text im PDF |
| Bankumsätze | Gegenseite und Verwendungszweck (in der Vergleichsform, siehe unten), Ende der IBAN ab vier Ziffern, Betrag (mit und ohne Vorzeichen), Datum |
| Buchungen und Konten | Buchungstext (in der Vergleichsform, siehe unten; die Buchungsliste vergleicht so auch den Kontonamen), Datum, Betrag, Kontonummer und -name (SKR03/SKR04 und eigene Konten, ohne Akzent; auch der [Name aus „Bank“](buchhaltung.md#die-seite-buchungen) an Geldkonten) |
| Wiederkehrende Vorgänge | Name, Kunde bei wiederkehrenden Rechnungen, Lieferant bei Dauerbelegen |
| Artikel, Textbausteine, Zeiteinträge | Nummer und Bezeichnung der Artikel, Name und Text der Textbausteine, beide ohne archivierte; Text, Projekt, Kunde und Datum der Zeiteinträge |
| Anlagen und Darlehen | Name, bei Anlagen auch Anlagekonto und Notiz |
| Kasse und Pauschalen | Nummer, Text/Anlass, Art, Datum, Betrag |
| Mitarbeiter | Name und Personalnummer (nie Steuer-ID, SV-Nummer, IBAN oder Geburtsdatum) |
| Finanzamt und Meldungen | Zeitraum bei Voranmeldungen und ZM („03/2026“, „Q1 2026“, bei jährlicher ZM „2026“), auch bei einer außerhalb von Haben abgegebenen und vermerkten ZM, Bezeichnung im Postfach |
| Archiv aus dem Umzug (abschaltbar unter Einstellungen › Bereiche › Schnellsuche) | Nummer, Kontakt, Bemerkung, Betrag, Datum; Text in den PDFs |

**Beträge** vergleicht die Suche mit dem Bruttobetrag bzw. dem gezahlten Betrag, nicht mit Netto, Steuer oder offenem Rest; bei Bankumsätzen, Kasse, Archivbelegen und Buchungen zählen beide Vorzeichen.

Rechnungen, in Haben erstellte Angebote und Belege in Fremdwährung findest du in der Schnellsuche und in der jeweiligen Liste sowohl über den Bruttobetrag in Belegwährung als auch über den Eurobetrag. Bei Angeboten gilt der Monatskurs zu **Leistung bis**, ersatzweise zu **Leistung von** oder zum Angebotsdatum. Solange der Kurs fehlt, trifft nur der Betrag in Belegwährung. Mit „€“ oder „EUR“ vergleicht die Suche denselben Zahlenwert in beiden Währungen.

| Eingabe | Findet |
| --- | --- |
| `1.234,56`, `19.99`, `89,90 €` | genau diesen Betrag |
| `1190`, `1.190 €` | alle Beträge von 1.190,00 bis 1.190,99 |

**Daten** wie `14.11.2026` oder `2026-11-14` treffen das Datum in jeder Gruppe, die oben „Datum“ nennt.

**Positionen und Texte** (nach dem Semikolon in der Tabelle) durchsucht Haben ab drei Zeichen, nicht bei einem Datum oder einem Betrag mit Cent, € oder EUR; eine Zahl wie `1190` sucht auch in Artikelnummern. In Positionen, Texten und Notiz passt auch ein Teil eines Worts: „Objekt Nord“ findet „Objekt Nordflügel“. Passt nur eine solche Stelle, zeigt der Treffer in der Schnellsuche sie, etwa „Position: Wartung Objekt Nord“. Die Listen der Kontakte, Rechnungen, Angebote und Belege suchen dort genauso. In der Schnellsuche steht ein Kontakt, der nur über eine Notiz passt, hinter denen, die selbst passen.

**Lieferant, Nummer und Dateiname** vergleicht die Suche bei Belegen nur über Buchstaben und Ziffern, klein und ohne Akzent: Punkt, Bindestrich, Leerzeichen, Schrägstrich und jedes andere Zeichen zählen nicht, „ABC“ findet „A.B.C. Energie GmbH“, „NL1“ findet „NL-1“, „Strasse“ findet „Straße“. Treffen diese Felder oder der Betrag, bleiben die Treffer aus Notiz, Positionen und PDF außen vor; erst wenn dort nichts passt, sucht Haben in diesen Texten weiter. So zeigt „Energie“ die Belege des Energieversorgers und nicht jeden, in dessen PDF das Wort vorkommt. Das gilt in der Schnellsuche und in der Belegliste.

**Dieselbe Vergleichsform** gilt in der Kontaktliste auch für Telefon und PLZ. Ausgenommen bleiben Datum, Betrag, IBAN-Ende ab vier Ziffern, DATEV-Debitor und -Kreditor sowie Kontonummer und Kontoname in der Schnellsuche; sie vergleichen wörtlich oder ohne Akzent.

**Text im PDF** von Belegen, übernommenen Rechnungen und dem Umzugsarchiv findet die Suche über Wortanfänge in beliebiger Reihenfolge: „Lindenhof Hausmeister“ findet „Hausmeisterdienst Lindenhof“, „meisterdienst“ nicht. Passt nur der PDF-Text, zeigt die Schnellsuche einen Ausschnitt mit dem Hinweis **PDF**. Scans ohne Textebene und Fotos findest du nur über ihre Felder, außer ein Dokumentenarchiv hat den [OCR-Text mitgeschickt](api.md#ocr-text-mitschicken). Ihn durchsucht Haben dann auch bei einem PDF statt der Textebene, der Hinweis heißt **OCR-Text**.

## Aktionen

Ab zwei Zeichen stehen unter den Seiten bis zu drei Aktionen, etwa **Neue Rechnung**, **Beleg hochladen** oder **Umsätze importieren**. Du findest sie über das, was du anlegen willst, und Wörter wie „neu“, „anlegen“, „erstellen“, „erfassen“, „hochladen“ oder „importieren“, zum Beispiel mit „kontakt anlegen“.

Eine Aktion öffnet nur das Formular, gespeichert oder gesendet wird nichts:

- **Neue Rechnung**, **Neue wiederkehrende Rechnung**, **Neues Angebot**, **Neuer Kontakt**, **Neuer Dauerbeleg**, **Buchung erfassen**, **Anlage übernehmen** und **Mitarbeiter anlegen** öffnen ihre Seite zum Anlegen.
- **Neuer Artikel**, **Neuer Textbaustein** und **Neuer Zeiteintrag** öffnen das Formular über ihrer Liste.
- **Beleg hochladen** und **Umsätze importieren** setzen den Fokus auf **Dateien auswählen** bzw. **Datei importieren**. Die Datei wählst du dann selbst, mit `Enter` oder einem Klick. Zeigt **Bank** dabei alle Konten oder ein Konto ohne **Datei importieren**, fragt ein Dialog zuerst nach dem Konto. Nimmt kein Konto eine Datei an, liegt der Fokus auf dem ersten Knopf im Seitenkopf.

**Tastenkürzel anzeigen** öffnet die [Übersicht der Tastenkürzel](barrierefreiheit.md#mit-der-tastatur-bedienen), am Handy der einzige Weg dorthin.

Aktionen für [ausgeblendete Menüpunkte](einrichtung.md#bereiche-ausblenden) fehlen; ohne „Rechnungen schreiben“ auch **Neue Rechnung**. Ist die Seite schon offen, fallen bei Belegen, Bankumsätzen und Zeiteinträgen die gesetzten Filter weg; ein Formular, das du gerade ausfüllst, bleibt stehen.

## Zuletzt angesehen

Ohne Eingabe zeigt die Suche die zuletzt geöffneten Kontakte, Rechnungen, Angebote und Belege, bis zu acht, und darunter die Seiten. Gemerkt werden sie nur in deinem Browser, getrennt je Instanz und Rolle; Haben prüft beim Anzeigen erneut, ob du sie sehen darfst.

## Steuerberatung

Der [Zugang für die Steuerberatung](steuerberatung.md) findet nur, was er auch sonst lesen darf: die Seiten seiner Navigation und die unter Auswertungen, festgeschriebene Rechnungen, alle Belege (auch ungebuchte), Buchungen und Sachkonten. Kontakte, Angebote, Lieferscheine, Rechnungsentwürfe, Bankumsätze, Mitarbeiter und das Umzugsarchiv erscheinen nicht, auch nicht unter „Zuletzt angesehen“, und von den Aktionen bekommt er nur **Tastenkürzel anzeigen**.
