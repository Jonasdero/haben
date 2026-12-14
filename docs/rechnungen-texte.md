---
title: "Artikel, Einheiten und Textbausteine"
description: >-
  Artikelkatalog, eigene Einheiten, Textbausteine mit Standard je Belegart, Platzhalter und
  Formatierung (fett, kursiv, Listen) für Rechnungen, Angebote und Mahnungen in Haben.
---

# Artikel, Einheiten und Textbausteine

Was hier steht, gilt für [Rechnungen](rechnungen.md), [Angebote](angebote.md) und zum Teil für [Mahnungen](rechnungen-zahlung.md#mahnwesen).

## Artikelkatalog

Den Menüpunkt **Artikel** blendest du unter [Einstellungen › Bereiche](einrichtung.md#bereiche-ausblenden) ein oder aus. Unter **Artikel** (Bereich Verkauf) legst du Positionen an, die du oft brauchst: Stundensatz, Tagessatz, Wartungspauschale.

- Ein Artikel hat Bezeichnung, Einheit, Preis und Steuersatz, optional einen **Text zur Position**, englische Texte (**Auf Englisch**, **Englischer Text**, siehe [Rechnungen auf Englisch](rechnungen.md#rechnungen-auf-englisch)), eine Artikelnummer, die Vorgabe **Kosten für § 35a EStG** ([Arbeits-, Maschinen- und Fahrtkosten](rechnungen-umsatzsteuer.md#arbeits--maschinen--und-fahrtkosten--35a-estg)) und eine interne Notiz. Unter **Preis ist** wählst du netto oder brutto.
- Passt der Preis nicht zum Preismodus des Belegs, rechnet Haben ihn beim Einfügen um: 9,80 € brutto werden in einer Netto-Rechnung zu 8,24 €. Ohne Steuerausweis bleibt der Preis, der Steuersatz wird 0 %.
- **Aus dem Katalog einfügen** im Editor sucht nach Bezeichnung und Artikelnummer und fügt den Artikel mit Menge 1 ein.
- Ein Klick in die Bezeichnung einer Position zeigt den Katalog. Wählst du einen Treffer, übernimmt die Position Text, Artikelnummer, Einheit, Preis und Steuersatz; die Menge bleibt. Ohne Auswahl bleibt die Bezeichnung freier Text.
- Unten in der Liste legst du mit **Neuen Artikel anlegen** bzw. **„…“ als neuen Artikel anlegen** einen Artikel an, ohne den Entwurf zu verlassen.
- **Als Artikel speichern** im Menü `⋯` einer Position legt sie im Katalog an.
- **CSV importieren** übernimmt Artikel aus einer Datei, etwa aus Lexware Office ([CSV-Import](csv-import.md#artikel)).
- Änderungen am Katalog wirken nur auf neue Positionen. Nicht mehr gebrauchte Artikel archivierst du. Über der Liste suchst du nach Bezeichnung, Nummer oder Text. **Archiviert** zeigt die abgelegten Artikel.

Wiederkehrende Rechnungen nutzen den Katalog nicht; die Artikelnummer trägst du dort je Position ein.

### Rabatte je Kunde

Öffne den Artikel und wähle unter **Rabatte je Kunde** den Knopf **Rabatt hinzufügen**. Wähle den Kunden und trage z. B. `10 %` oder `5,00` ein. Mit dem Papierkorb neben dem Rabatt entfernst du ihn. Bei inaktiven Kunden siehst du Namen und Rabatt. Den Rabatt kannst du nur entfernen. Speichere den Artikel.

Beim Einfügen in eine Rechnung, ein Angebot oder eine direkte Auftragsbestätigung übernimmt Haben den [Positionsrabatt](rechnungen.md#rabatte) für den gewählten Kunden. Ein fester Rabatt gilt je Einheit, netto oder brutto wie der Artikel. Er darf den Einzelpreis auch nach einer Preissenkung nicht übersteigen. Für drei Stunden mit 5 € Rabatt je Stunde stehen bei gleicher Preisart 15 € an der Position. Änderst du die Menge, passt Haben den Betrag an, bis du den Rabatt überschreibst oder löschst. Öffnest du einen gespeicherten Entwurf erneut, gilt der gespeicherte Betrag für die ganze Position.

Wechselst du im Entwurf den Kunden, behalten eingefügte Positionen ihren Rabatt.

## Eigene Einheiten

Unter **Einstellungen › Rechnungen › Einheiten** legst du weitere Einheiten an, etwa `UE` für eine Unterrichtseinheit oder `m²`, `lfm` und `kg`. Sie stehen dann in Artikeln, Rechnungen, Angeboten und Serienrechnungen zur Wahl.

- **Bezeichnung:** wie auf dem Beleg, höchstens 10 Zeichen. Groß- und Kleinschreibung zählen nicht, und keine eigene Einheit heißt wie eine feste.
- **Code:** Die E-Rechnung verlangt für jede Einheit einen Code nach [UN/ECE Recommendation 20](https://unece.org/trade/uncefact/cl-recommendations), etwa `MTR` für Meter, `MTK` für Quadratmeter oder `KGM` für Kilogramm. Passt keiner, nimm `C62` (Stück).
- **Archivieren statt löschen:** Eine Einheit lässt sich weder umbenennen noch löschen. Archiviert steht sie nicht mehr zur Wahl; wo sie schon steht, bleibt sie.
- Steht in einer Position eine unbekannte Einheit, etwa aus der [REST-API](api.md), nennt Haben das vor dem Festschreiben.
- Auf englischen Belegen steht eine eigene Einheit wie angelegt.

## Fett, kursiv, unterstrichen und Listen

Im Kopftext, im Text zu einer Position und im Fußtext, ebenso bei Artikeln, Textbausteinen und in Einleitung und Schluss einer Mahnung, gibt es einfache Auszeichnungen:

| Eingabe | Darstellung |
| --- | --- |
| `*Text*` oder `**Text**` | **Text** |
| `_Text_` | *Text* |
| `__Text__` | unterstrichen |
| `___Text___` | kursiv und unterstrichen |
| `` `Text` `` | Text wörtlich, ohne Auszeichnung und ohne die Backticks |
| `- Text` oder `* Text` am Zeilenanfang | Aufzählung mit • |
| `1. Text` am Zeilenanfang | nummerierte Liste |

- Markierst du Text, erscheinen darüber die Knöpfe **F**, **K** und **U**; oder <kbd>Strg</kbd>/<kbd>⌘</kbd>+<kbd>B</kbd>, <kbd>I</kbd>, <kbd>U</kbd>. Ein zweiter Klick nimmt die Auszeichnung zurück.
- Die Zeichen müssen den Text direkt umschließen. Mit `\` davor bleibt ein Zeichen wörtlich, etwa `\*` oder `\1. Rate`, wenn eine Zeile keine Liste werden soll.
- Listen haben eine Ebene; Haben zeigt die getippte Nummer.
- HTML, Links und sonstige Markdown- oder Typst-Befehle werden nicht ausgeführt.
- Die E-Rechnung enthält den Text ohne Auszeichnungszeichen. Die Zeichen zählen bei der Grenze von 2000 Zeichen mit.

## Textbausteine

Den Menüpunkt **Textbausteine** blendest du unter [Einstellungen › Bereiche](einrichtung.md#bereiche-ausblenden) ein oder aus. Unter **Textbausteine** (Bereich Verkauf) legst du Kopf- und Fußtexte an, etwa Pflichtangaben eines Kunden, eine Einleitung je Projekt oder einen Dank.

- Ein Baustein hat eine **Bezeichnung** (nur für die Auswahl), eine **Art** und den **Text**. Ein **Kopftext** steht als Einleitung über den Positionen, ein **Fußtext** als Hinweis unter den Summen.
- Optional ordnest du ihn einem **Kunden** zu. Bei Belegen an diesen Kunden steht er in der Auswahl oben unter „Für diesen Kunden“.
- **Textbaustein einfügen** in Rechnung, Angebot und wiederkehrender Rechnung fügt eine **Kopie** ein: Du kannst sie im Beleg anpassen, spätere Änderungen am Baustein ändern keinen Beleg.
- Die Liste durchsucht Bezeichnung und Text. **Archiviert** zeigt die abgelegten Bausteine. **Löschen** nimmt einen Baustein nach einer Rückfrage endgültig weg; Belege behalten ihren Text.

### Standard je Belegart

Unter **Standard für** machst du einen Baustein zum Standard einer Belegart. Er füllt neue Belege dieser Art vor, auch Entwürfe aus der [REST-API](api.md) und aus **Leistungen abrechnen**. Rechnungen aus einem Angebot, aus einer wiederkehrenden Rechnung und Abrechnungen eines Shops behalten ihre eigenen Texte. Bestehende Belege ändern sich nicht.

| Belegart | Kopftext | Fußtext |
| --- | --- | --- |
| Rechnung, Angebot | Kopftext des neuen Entwurfs | Fußtext des neuen Entwurfs |
| Mahnung, je Stufe (Zahlungserinnerung, 1. Mahnung, letzte Mahnung) | Einleitung der Stufe | Schluss der Stufe |
| Auftragsbestätigung | Kopftext im Formular; aus einem Angebot, wenn es keinen hat | Fußtext im Formular; aus einem Angebot, wenn es keinen hat |
| Lieferschein | – | Hinweis |

- Je Belegart und Art gibt es einen Standard, bei der Mahnung je Stufe. Ein neuer Standard löst den bisherigen ab; ein archivierter Baustein ist keiner mehr.
- Ein Standard gilt für alle Kunden; ein Baustein für einen bestimmten Kunden kann keiner sein.
- Auftragsbestätigung auf Abruf und Lieferschein zur Rechnung nehmen den Standard bei jedem Erzeugen.

### Platzhalter

Haben setzt Platzhalter in Kopf- und Fußtext von Rechnung und Angebot ein (in Vorschau, Entwurfs-PDF und beim Festschreiben; im Entwurf bleiben sie stehen) und in den [E-Mail-Vorlagen](rechnungen.md#per-e-mail-versenden). In Einleitung und Schluss einer Mahnung gilt nur `{ansprechpartner}`. Nach dem Ersetzen muss die Einleitung noch Text enthalten. Lieferscheine haben keine Platzhalter.

So setzt du einen ein:

- **{ } Platzhalter** rechts über dem Feld öffnet die Platzhalter, die dieses Feld kennt, nach Gruppen. Im Beleg steht neben jedem sein Wert, etwa die Fälligkeit, ohne Wert „noch leer“. Ein Klick setzt ihn an die Stelle, an der du zuletzt im Feld warst.
- Tippst du `{`, erscheint dieselbe Liste an der Schreibmarke. Weitere Buchstaben filtern, `Enter` oder `Tab` setzt ein und schließt die Klammer, `Esc` lässt das Getippte stehen.
- Einen Platzhalter, den das Feld nicht kennt, nennt ein Hinweis unter dem Feld. Haben lässt ihn als Text stehen, speichern kannst du trotzdem.

| Platzhalter | Wert | gilt in |
| --- | --- | --- |
| `{art}` | Rechnung, Abschlagsrechnung, Schlussrechnung, Stornorechnung, Rechnungskorrektur bzw. Angebot | Belegtext, E-Mail |
| `{nummer}` | Nummer des Belegs; im Entwurf die voraussichtliche bzw. „ENTWURF“ | Belegtext, E-Mail |
| `{datum}` | Rechnungs- bzw. Angebotsdatum | Belegtext, E-Mail |
| `{betrag}` | Gesamtbetrag brutto; bei der Schlussrechnung nach Abzug der Abschläge, bei Mahnungen der offene Betrag mit Gebühren und Zinsen | Belegtext, E-Mail |
| `{faellig}` | Fälligkeit (nur Rechnung) | Belegtext, E-Mail |
| `{gueltig}` | gültig bis (nur Angebot) | Belegtext, E-Mail |
| `{kunde}`, `{firma}` | Name des Kunden, dein Firmenname | Belegtext, E-Mail |
| `{ansprechpartner}` | Name des am Beleg gewählten Ansprechpartners beim Kunden. Mahnungen übernehmen ihn aus der Rechnung. Ohne Auswahl bleibt der Wert leer. | Belegtext, Mahnung, E-Mail |
| `{leistungszeitraum}` | Leistungszeitraum oder Leistungsdatum | Belegtext |
| `{iban}`, `{bic}` | IBAN und BIC des [Zahlungskontos](rechnungen-zahlung.md#zahlungskonto) der Rechnung | Belegtext |
| `{zahlbar}` | „, zahlbar bis zum …“ samt Skontofristen bei Rechnungen mit positivem Betrag und Zahlungsart Überweisung; bei Lastschrift und „Bereits bezahlt“ leer | E-Mail |
| `{absender}` | Name der Person, die das Versandformular öffnet. Bei automatischem Versand, ohne Namen oder mit einer E-Mail-Adresse als Namen bleibt der Wert leer. | E-Mail |
| `{stufe}`, `{frist}` | Mahnstufe und neue Zahlungsfrist (nur Mahnungen) | E-Mail |

Beispiel: „Bitte überweisen Sie {betrag} bis zum {faellig} auf das Konto {iban}.“ Kopien und die Rechnung aus einem Angebot übernehmen die Platzhalter, nicht die Werte. [Wiederkehrende Rechnungen](rechnungen.md#wiederkehrende-rechnungen) haben zusätzlich eigene. Im Zahlungssatz aus den [Firmendaten](einrichtung.md#firmendaten) gelten die Platzhalter für den Belegtext.
