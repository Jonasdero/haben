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
- **Einstellungen › Import** übernimmt Artikel aus einer Datei (**Was importieren?** „Artikel“), etwa aus Lexware Office ([CSV-Import](csv-import.md#artikel)).
- Änderungen am Katalog wirken nur auf neue Positionen; offene [Zeiteinträge mit Artikel](leistungen.md#sätze-aus-artikeln) rechnen mit dem aktuellen Stand ab. Nicht mehr gebrauchte Artikel archivierst du. Über der Liste suchst du nach Bezeichnung, Nummer oder Text. **Archiviert** zeigt die abgelegten Artikel.

In der Vorlage einer [wiederkehrenden Rechnung](rechnungen.md#wiederkehrende-rechnungen) wählst du Artikel genauso. Neue Artikel legst du dort nicht an.

### Rabatte je Kunde

Öffne den Artikel und wähle unter **Rabatte je Kunde** den Knopf **Rabatt hinzufügen**. Wähle den Kunden und trage z. B. `10 %` oder `5,00` ein. Mit dem Papierkorb neben dem Rabatt entfernst du ihn. Bei inaktiven Kunden siehst du Namen und Rabatt. Den Rabatt kannst du nur entfernen. Speichere den Artikel.

Beim Einfügen in eine Rechnung, ein Angebot oder eine direkte Auftragsbestätigung übernimmt Haben den [Positionsrabatt](rechnungen.md#rabatte) für den gewählten Kunden, ebenso beim [Abrechnen von Zeiteinträgen](leistungen.md#abrechnen). Ein fester Rabatt gilt je Einheit, netto oder brutto wie der Artikel. Er darf den Einzelpreis auch nach einer Preissenkung nicht übersteigen. Für drei Stunden mit 5 € Rabatt je Stunde stehen bei gleicher Preisart 15 € an der Position. Änderst du die Menge, passt Haben den Betrag an, bis du den Rabatt überschreibst oder löschst. Öffnest du einen gespeicherten Entwurf erneut, gilt der gespeicherte Betrag für die ganze Position.

Wechselst du im Entwurf den Kunden, behalten eingefügte Positionen ihren Rabatt.

Wiederkehrende Rechnungen haben keinen Positionsrabatt. Gilt für den Kunden ein Rabatt, steht in der Vorlage der volle Einzelpreis, und ein Hinweis unter der Position nennt den Rabatt und den Einzelpreis danach. Soll er gelten, trag diesen Preis ein.

### Pflichtfelder

Braucht jede Rechnung über einen Artikel eine bestimmte Angabe, etwa die Seriennummer eines verkauften Geräts, legst du sie am Artikel fest: Trag eine **Artikelnummer** ein, wähle unter **Pflichtfelder** den Knopf **Pflichtfeld hinzufügen** und gib den Namen ein, z. B. `Seriennummer`. Je Artikel gehen bis zu 10.

- Jede Rechnungsposition mit dieser Artikelnummer zeigt das Feld unter der Bezeichnung. Auf der Rechnung und in der E-Rechnung steht die Angabe als Zeile „Seriennummer: ABC123“ unter der Beschreibung. Schreibst du die Zeile dort selbst, muss die Angabe direkt hinter dem Doppelpunkt stehen, nicht darunter.
- Fehlt sie, speicherst du den Entwurf trotzdem, aber er lässt sich nicht festschreiben, auch nicht über die [REST-API](api.md#festschreiben-und-versenden).
- Auch eine [Abschlagsrechnung](rechnungen.md#abschlags--und-schlussrechnung) mit dieser Artikelnummer verlangt die Angabe, also schon vor der Lieferung. Kennst du sie noch nicht, trag den Abschlag als Position ohne Artikelnummer ein.
- Verkaufst du mehrere Geräte, leg je Gerät eine Position an (**⋯ → Duplizieren**) oder trag bei Menge 2 beide Nummern mit Komma ein. **Duplizieren** und **Kopieren** übernehmen die Angaben nicht.
- Angebote, Auftragsbestätigungen und Lieferscheine fragen nicht danach. Kommt die Beschreibung von dort in die Rechnung, füllt eine Zeile „Seriennummer: ABC123“ darin das Feld. Ergänzt du sie erst am Lieferschein, nimm die [Rechnung aus Lieferscheinen](angebote.md#rechnung-aus-lieferscheinen).
- Die Vorlage einer [wiederkehrenden Rechnung](rechnungen.md#wiederkehrende-rechnungen), die aktiv ist und sofort festschreibt, speicherst du nur mit allen Angaben. Kommt ein Pflichtfeld erst später an den Artikel, bleiben ihre Rechnungen als Entwurf stehen, bis du die Angabe in der Vorlage ergänzt; die Vorlage nennt den Grund.

Der Name steht auch auf englischen Belegen so, wie du ihn eingibst. Haben mehrere Artikel dieselbe Nummer, zählt der mit derselben Bezeichnung; passt keine, fragt die Position die Felder aller ab. Archivierte Artikel verlangen nichts. Änderst du die Artikelnummer am Artikel, verlangen offene Entwürfe und Vorlagen mit der alten Nummer die Angabe nicht mehr und lassen sich ohne sie festschreiben, bis du dort die neue Nummer einträgst.

## Eigene Einheiten

Unter **Einstellungen › Stammdaten › Einheiten** legst du weitere Einheiten an, etwa `UE` für eine Unterrichtseinheit oder `m²`, `lfm` und `kg`. Sie stehen dann in Artikeln, Rechnungen, Angeboten und Serienrechnungen zur Wahl.

- **Bezeichnung:** wie auf dem Beleg, höchstens 10 Zeichen. Groß- und Kleinschreibung zählen nicht, und keine eigene Einheit heißt wie eine feste.
- **Code:** Die E-Rechnung verlangt für jede Einheit einen Code nach [UN/ECE Recommendation 20](https://unece.org/trade/uncefact/cl-recommendations), etwa `MTR` für Meter, `MTK` für Quadratmeter oder `KGM` für Kilogramm. Passt keiner, nimm `C62` (Stück).
- **Archivieren statt löschen:** Eine Einheit lässt sich weder umbenennen noch löschen. Archiviert steht sie nicht mehr zur Wahl; wo sie schon steht, bleibt sie.
- Steht in einer Position eine unbekannte Einheit, etwa aus der [REST-API](api.md), nennt Haben das vor dem Festschreiben.
- Auf englischen Belegen steht eine eigene Einheit wie angelegt.

## Fett, kursiv, unterstrichen und Listen

Im Kopftext, im Text zu einer Position, in einer [Textzeile](rechnungen.md#überschriften-textzeilen-zwischensummen-und-paketpreise) und im Fußtext, ebenso bei Artikeln, Textbausteinen und in Einleitung und Schluss einer Mahnung, gibt es einfache Auszeichnungen:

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
| Mahnung, je Stufe (Zahlungserinnerung, 1. Mahnung, letzte Mahnung) | Einleitung der Stufe, mit Anrede | Schluss der Stufe |
| Auftragsbestätigung | Kopftext im Formular; aus einem Angebot, wenn es keinen hat | Fußtext im Formular; aus einem Angebot, wenn es keinen hat |
| Lieferschein | – | Fußtext des neuen Entwurfs |

- Je Belegart und Art gibt es einen Standard, bei der Mahnung je Stufe. Ein neuer Standard löst den bisherigen ab; ein archivierter Baustein ist keiner mehr.
- Mit mehreren [Markenprofilen](beleggestaltung.md#markenprofile) wählst du unter **Markenprofil**, ob der Standard für alle Marken oder nur für ein Profil gilt. Der eines Profils geht vor. Lieferscheine und Auftragsbestätigungen nehmen das Profil ihrer Rechnung oder ihres Angebots, sonst das Standardprofil.
- Ein Standard gilt für alle Kunden; ein Baustein für einen bestimmten Kunden kann keiner sein.
- Die Auftragsbestätigung auf Abruf nimmt den Standard bei jedem Erzeugen.

### Platzhalter

Haben setzt diese Platzhalter in Kopf- und Fußtext von Rechnung und Angebot ein (in Vorschau, Entwurfs-PDF und beim Festschreiben; im Entwurf bleiben sie stehen) und in den [E-Mail-Vorlagen](rechnungen.md#per-e-mail-versenden). In Einleitung und Schluss einer Mahnung gelten `{ansprechpartner}` und `{kundennummer}`. Nach dem Ersetzen muss die Einleitung noch Text enthalten. Lieferscheine haben keine Platzhalter.

So setzt du einen ein:

- **{ } Platzhalter** rechts über dem Feld öffnet die Platzhalter, die dieses Feld kennt, nach Gruppen. Im Beleg steht neben jedem sein Wert, etwa die Fälligkeit, ohne Wert „noch leer“. Ein Klick setzt ihn an die Stelle, an der du zuletzt im Feld warst.
- Tippst du `{`, erscheint dieselbe Liste an der Schreibmarke. Weitere Buchstaben filtern, `Enter` oder `Tab` setzt ein und schließt die Klammer, `Esc` lässt das Getippte stehen.
- Bei Textbausteinen sowie im Kopf- und Fußtext weist Haben unter dem Feld auf unbekannte Platzhalter hin. Du kannst den Text trotzdem speichern.

| Platzhalter | Wert | gilt in |
| --- | --- | --- |
| `{art}` | Rechnung, Abschlagsrechnung, Schlussrechnung, Stornorechnung, Rechnungskorrektur, Gutschrift (eine [erhaltene](rechnungen.md#erhaltene-gutschrift)) bzw. Angebot | Textbaustein, E-Mail |
| `{nummer}` | Nummer des Belegs; im Entwurf die voraussichtliche bzw. „ENTWURF“ | Textbaustein, E-Mail |
| `{datum}` | Rechnungs- bzw. Angebotsdatum | Textbaustein, E-Mail |
| `{betrag}` | Gesamtbetrag brutto; bei der Schlussrechnung nach Abzug der Abschläge, bei Mahnungen der offene Betrag mit Gebühren und Zinsen | Textbaustein, E-Mail |
| `{faellig}` | Fälligkeit (nur Rechnung) | Textbaustein, E-Mail |
| `{gueltig}` | gültig bis (nur Angebot) | Textbaustein, E-Mail |
| `{kunde}`, `{firma}` | Name des Kunden, dein Firmenname | Textbaustein, E-Mail |
| `{marke}` | Marke aus dem [Markenprofil](beleggestaltung.md#markenprofile) des Belegs, ohne Marke dein Firmenname | E-Mail |
| `{kundennummer}` | Kundennummer aus dem Beleg, bei Mahnungen aus der Rechnung. Fehlt die Nummer im Beleg, bleibt der Wert leer. | Textbaustein, Mahnung, E-Mail, **Einstellungen › Belegtexte › Zahlung per Überweisung** |
| `{ansprechpartner}` | Name des am Beleg gewählten Ansprechpartners beim Kunden. Mahnungen übernehmen ihn aus der Rechnung. Ohne Auswahl bleibt der Wert leer. | Textbaustein, Mahnung, E-Mail |
| `{anrede}` | Persönliche Anrede der am Beleg gewählten Person, so wie du sie am [Ansprechpartner](kontakte.md#ansprechpartner) eingetragen hast, etwa „Sehr geehrte Frau Muster“. Ohne gewählte Person gilt die Anrede am [Kontakt](kontakte.md). Ist dort oder an der gewählten Person keine eingetragen, steht „Guten Tag“; Haben leitet sie nie aus dem Namen ab. | Textbaustein |
| `{leistungszeitraum}` | Leistungszeitraum oder Leistungsdatum | Textbaustein |
| `{iban}`, `{bic}` | IBAN und BIC des [Zahlungskontos](rechnungen-zahlung.md#zahlungskonto) der Rechnung | Textbaustein |
| `{zahlbar}` | „, zahlbar bis zum …“ samt Skontofristen bei Rechnungen mit positivem Betrag und Zahlungsart Überweisung; bei Lastschrift und „Bereits bezahlt“ leer | E-Mail |
| `{zahlungslink}` | [Zahlungslink](rechnungen-zahlung.md#zahlungslink) mit eingesetztem Betrag, immer der gerade in den Firmendaten eingetragene; leer, wo es [keinen gibt](rechnungen-zahlung.md#zahlungslink), und in der Rechnungsmail bei Lastschrift, „Bereits bezahlt“, Storno, Korrektur und Abtretung | E-Mail (Rechnung, Mahnung) |
| `{absender}` | Name der Person, die das Versandformular öffnet. Bei automatischem Versand, ohne Namen oder mit einer E-Mail-Adresse als Namen bleibt der Wert leer. | E-Mail |
| `{stufe}`, `{frist}` | Mahnstufe und neue Zahlungsfrist (nur Mahnungen) | E-Mail |

Beispiel: „Bitte überweisen Sie {betrag} bis zum {faellig} auf das Konto {iban}.“ Mit `{anrede}, vielen Dank für Ihren Auftrag.` beginnt die Einleitung für Frau Muster mit „Sehr geehrte Frau Muster, vielen Dank für Ihren Auftrag.“ Wechselst du im Entwurf den Ansprechpartner, wechselt die Anrede mit. In wiederkehrenden Rechnungen gilt die Person aus der Vorlage, ohne sie die Anrede am Kontakt. Kopien und die Rechnung aus einem Angebot übernehmen die Platzhalter, nicht die Werte. [Wiederkehrende Rechnungen](rechnungen.md#wiederkehrende-rechnungen) haben zusätzlich eigene.
