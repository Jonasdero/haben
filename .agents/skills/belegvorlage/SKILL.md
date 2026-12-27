---
name: "belegvorlage"
description: "Eigenes Layout für Belege von Haben in Typst schreiben oder ändern: Rechnung, Angebot, Auftragsbestätigung, Lieferschein und Mahnung. Mit allen Feldern, die Haben der Vorlage übergibt (Feldvertrag v1), den Schriften, den Pflichtangaben und dem, was Haben beim Hochladen prüft. Braucht kein Repository."
---

# Eigene Belegvorlage für Haben

Haben setzt Belege mit [Typst](https://typst.app/docs/) 0.14.2 als PDF/A-3b. Ein eigenes Layout ist eine einzelne `.typ`-Datei. Haben übergibt ihr die Daten des Belegs fertig formatiert, die Vorlage rechnet nichts: Beträge, Daten und Mengen sind Text; nur `totalAmount` ist zusätzlich eine Zahl in Cent, für eigene QR-Codes und Links. Die E-Rechnung (ZUGFeRD-XML) hängt Haben selbst an, eine Vorlage kann sie nicht verlieren.

## Daten lesen

```typst
#let d = json(bytes(sys.inputs.data))
```

Es gibt zwei Arten mit eigenen Feldern: **Beleg** (Rechnung, Storno, Korrektur, Angebot, Auftragsbestätigung, Lieferschein) und **Mahnung**. Beim Hochladen wählt man, wofür das Layout ist.

- Ein Feld mit „Immer da: nein“ kann fehlen. Lies es mit `d.at("feld", default: none)`, sonst bricht das Layout bei Belegen ohne dieses Feld.
- `null` heißt: auf diesem Beleg gibt es das nicht. Prüfe mit `!= none`.
- Text mit Auszeichnungen kommt dreimal: als reiner Text (`intro`), in Abschnitten (`introFormatted`, je Abschnitt `text`, `bold`, `italic`, `underline`) und in Blöcken (`introBlocks`): Absätze mit ihren Abschnitten und Listen mit fertigem Zeichen je Punkt. Für das Blatt die Blöcke nehmen, Punkte mit hängendem Einzug; die Startvorlage zeigt es mit `textbloecke`. Zwischen zwei Blöcken steht ein Zeilenumbruch. Die Fußzeile hat keine Blöcke, dort `footerFormatted`.
- Neue Felder kommen nur dazu. Ein Layout für Version 1 bekommt auch künftig alle Felder dieser Version mit gleichem Namen und Typ.

## Schriften

Eingebaut sind diese Schriften; andere fehlen auf dem Server, außer eigenen (unten), und PDF/A verlangt eingebettete Schriften. Die in der Gestaltung gewählte steht in `d.font`:

- „IBM Plex Sans“, dazu „IBM Plex Sans Medm“ (500) und „IBM Plex Sans SmBld“ (600), normal und kursiv
- „IBM Plex Serif“, dazu „IBM Plex Serif Medm“ (500) und „IBM Plex Serif SmBld“ (600), normal und kursiv
- „Source Sans 3“, Gewichte 400, 500 und 600, normal und kursiv
- „Fira Sans“, Gewichte 400, 500 und 600, normal und kursiv
- „Figtree“, Gewichte 400, 500 und 600, normal und kursiv
- „Inter“, Gewichte 400, 500 und 600, normal und kursiv
- „Libre Franklin“, Gewichte 400, 500 und 600, normal und kursiv
- „Literata“, Gewichte 400, 500 und 600, normal und kursiv
- „Lora“, Gewichte 400, 500 und 600, normal und kursiv
- „Nunito Sans“, Gewichte 400, 500 und 600, normal und kursiv

Dazu kommen eigene Schriften, die jemand unter Einstellungen › Beleggestaltung › Layouts › Eigene Schriften hochgeladen hat (OTF oder TTF je Schnitt). Nenne sie mit dem Familiennamen, den Haben in der Liste der Schriften zeigt (so findet Typst sie), etwa `#set text(font: "Hausschrift")`. Fehlt eine Familie, setzt Typst eine Ersatzschrift, und Haben nennt sie nach dem Hochladen oder Ersetzen des Layouts und über der Vorschau. Für alle Fälle eine eingebaute dahinter: `font: ("Hausschrift", d.font.regular)`.

## Dateien und Pakete

- Logo und PNG- oder JPEG-Briefpapier liegen beim Setzen neben der Vorlage; ihre Dateinamen stehen in `d.logo` und `d.background` (fehlen ohne). PDF-Briefpapier liegt nicht neben der Vorlage und fehlt in `d.background`, denn Haben unterlegt es nach dem Setzen. Lies das Logo mit `image(d.logo, alt: d.author)`, nie mit festem Namen; der Alternativtext nennt die Firma für Screenreader.
- Andere Dateien gibt es nicht, und Typst liest nichts außerhalb des Ordners der Vorlage.
- Pakete (`#import "@preview/name:1.2.3"`) nur mit fester Version. Haben fragt beim Hochladen nach, lädt sie nach der Bestätigung einmal und setzt danach ohne Netz. Ohne Paket ist ein Layout einfacher zu prüfen; ein zur Laufzeit zusammengesetzter Paketname scheitert.
- Ein Lauf darf höchstens 5 Sekunden dauern, sonst bricht Haben ihn ab.

## Pflichtangaben

Vor dem Setzen sucht Haben im Quelltext jedes Feld, das in den Tabellen unten „Pflicht im Layout: ja“ hat, etwa `taxNote` für den Hinweis bei Kleinunternehmern oder Reverse Charge, `reference` für den Bezug einer Stornorechnung und `legal` für die Angaben einer GmbH. Nennt das Layout eines davon nicht, lehnt Haben es ab, auch wenn kein Beispiel das Feld füllt. Zeige jedes dieser Felder, wenn es einen Wert hat.

Danach setzt Haben das Layout mit Beispieldaten und lehnt es ab, wenn auf dem Blatt etwas davon fehlt:

- Absender mit Name und vollständiger Anschrift, also Straße sowie PLZ und Ort (`author` und `senderLine`; die Fußzeile genügt dafür nicht, denn was dort steht, legt die Gestaltung fest; § 14 Abs. 4 Nr. 1 UStG) und Empfänger (`recipient`), die Bezeichnung des Belegs (`title`, keine feste Überschrift wie „Rechnung“), bei Storno und Korrektur der Bezug auf die Rechnung (`reference`; § 31 Abs. 5 UStDV), Angaben aus `meta`, auf Belegen jede Zeile (Nummer, Datum, Leistungsdatum, Referenzen).
- Jede Position mit Menge und Bezeichnung (`lines`), die Summen mit Umsatzsteuer und Steuersatz je Satz, etwa „Umsatzsteuer 19 %“ (`totals.rows`, bei Bruttopreisen in `totals.included`, bei Fremdwährung zusätzlich in Euro in `totals.euroTax`), der Hinweis ohne Steuerausweis (`taxNote`), bei Skonto der Zahlungssatz (`payment`; § 14 Abs. 4 Nr. 7 UStG), auf Rechnungen die Steuernummer oder die USt-IdNr. des Ausstellers, eine genügt (meist in der Fußzeile, `footer`; § 14 Abs. 4 Nr. 2 UStG; Angebot, Auftragsbestätigung, Lieferschein und Mahnung brauchen keine) und bei GmbH oder UG die Pflichtangaben aus `legal`, gern je Angabe auf eigener Zeile (Trenner „ · “; § 14 Abs. 4 UStG, § 35a GmbHG). Die Stelle, die in der Gestaltung gewählt ist, nennt `look.legalPosition` („spalte“ neben `footer`, „zeile“ darunter, „layout“ nach deiner Wahl); stehen die Angaben über Platzhalter schon in der Fußzeile, ist `legal` null. Ein Layout, das `look.legalPosition` nicht nennt, bekommt die Platzhalter leer und die Angaben nur über `legal`, damit nichts doppelt steht.
- Bei einem Entwurf der Vermerk aus `draft` auf jeder Seite.
- Mehrseitige Belege müssen gehen: Die Beispiele haben bis zu 40 Positionen und bis zu 15 Zeilen im Infoblock.

Die Prüfung findet nur Offensichtliches. Für ein eigenes Layout übernimmt Haben keine Gewähr: Wer es hochlädt, ist selbst dafür verantwortlich, dass es alle Angaben richtig zeigt und die Belege den gesetzlichen Anforderungen genügen.

## Grundgerüst

```typst
#let d = json(bytes(sys.inputs.data))

#set page(paper: "a4", margin: (top: 20mm, bottom: 30mm, left: 25mm, right: 20mm),
  // Pflicht: Der Vermerk eines Entwurfs steht über jeder Seite
  foreground: if d.at("draft", default: none) != none { place(center + horizon, rotate(-30deg, text(60pt, fill: luma(200), d.draft))) },
  footer: context grid(columns: d.footer.len() * (1fr,), gutter: 6mm, ..d.footer.map(spalte => text(7pt, spalte.join("\n")))),
)
#set text(font: d.font.regular, size: 9.5pt, fill: rgb(d.palette.ink), lang: "de")

#let ecke = (links: left, mitte: center, rechts: right).at(d.look.logoPosition)
// „mitte“ meint die Mitte des Blatts: Bei 25 und 20 mm Rand liegt sie 2,5 mm links der Mitte des Satzspiegels
#if d.at("logo", default: none) != none { place(top + ecke, dx: if ecke == center { -2.5mm } else { 0mm }, image(d.logo, height: d.look.logoHeight * 1mm, alt: d.author)) }
#text(7pt, d.senderLine) \
#d.recipient.join("\n")

#for m in d.meta [ #m.label: #m.value \ ]
= #d.title
#if d.reference != none { par(d.reference) }
#table(columns: 5, [Pos.], [Bezeichnung], [Menge], [USt], [Betrag], ..d.lines.map(l => (l.pos, l.description, l.quantity, l.rate, l.net)).flatten())
#if d.totals != none {
  for r in d.totals.rows [ #r.label: #r.value \ ]
  strong[#d.totals.gross.label: #d.totals.gross.value]
  // Bruttopreise: Umsatzsteuer je Satz steht nur hier; Fremdwährung: Umsatzsteuer in Euro
  for block in (d.totals.at("included", default: none), d.totals.at("euroTax", default: none)) {
    if block != none [ \ #block.label \ #for r in block.rows [ #r.label: #r.value \ ] ]
  }
}
#if d.taxNote != none { par(d.taxNote) }
#if d.payment != none { par(d.payment) }
#if d.legal != none { text(7pt, d.legal) }
```

## Prüfen

Haben bietet unter Einstellungen › Beleggestaltung › Layouts die eingebauten Layouts in jeder Variante als Grundlage und die Beispieldaten zum Herunterladen an. Liest die Vorlage Optionen, stehen sie in der Datei fest als `#let optionen = (…)`, denn ein eigenes Layout bekommt `look.options` leer. Die Beispieldaten sind eine Liste aus `name` und `data`; ein Beispiel daraus geht mit der Typst-CLI so (die Schriften oben gibt es frei unter der SIL Open Font License, etwa bei Google Fonts):

```sh
jq '.[0].data' beispieldaten-beleg.json > beispiel.json
typst compile --input data="$(cat beispiel.json)" --font-path schriften/ vorlage.typ
```

## Bestehendes Layout aktualisieren

Ein Layout läuft ohne Änderung weiter, solange seine Version des Feldvertrags gilt. Neuere Felder lohnen sich trotzdem:

- **Stelle des Logos:** `look.logoPosition` ist „links“, „mitte“ oder „rechts“. Wer nur `look.logoLeft` liest, setzt das Logo bei „mitte“ rechts; die Gestaltung weist dann darauf hin. Ersetzen durch:

  ```typst
  #let stelle = d.look.at("logoPosition", default: if d.look.logoLeft { "links" } else { "rechts" })
  #let ecke = (links: left, mitte: center, rechts: right).at(stelle)
  ```

  „mitte“ meint die Mitte des Blatts. Sind der linke und der rechte Rand verschieden, gleicht `dx` das aus, bei 25 und 20 mm etwa `dx: -2.5mm`.
- **Gruppen im Infoblock:** Jede Zeile in `meta` hat `group`: „kerndaten“ für die Kerndaten, „referenz“ für weitere Referenzen wie Auftrag, Lieferschein oder Leitweg-ID. Ein Layout kann die Referenzen gesondert setzen, etwa zweispaltig vor dem Betreff, wenn sie neben der Anschrift keinen Platz mehr haben. Alle Zeilen untereinander bleiben richtig.
- **Namenszusatz:** `authorAddition` ist der Zusatz zum Firmennamen, etwa „Inh. Max Mustermann“, und fehlt ohne Zusatz. Die Fußzeile in `footer` nennt ihn schon. Ein Layout, das `author` groß in den Briefkopf setzt, zeigt ihn klein darunter:

  ```typst
  #let zusatz = d.at("authorAddition", default: none)
  #if zusatz != none { text(size: 8.5pt, zusatz) }
  ```

## Felder (Feldvertrag v1)

### Beleg: Rechnung, Storno, Korrektur, Angebot, Auftragsbestätigung, Lieferschein

| Feld | Typ | Immer da | Pflicht im Layout | Bedeutung |
| --- | --- | --- | --- | --- |
| `docTitle` | `string` | ja |  | Titel des PDF-Dokuments, z. B. „Rechnung 2026-001“ |
| `author` | `string` | ja |  | Verfasser im PDF, der Firmenname |
| `authorAddition` | `string` | nein |  | Namenszusatz der Firma, z. B. „Inh. Max Mustermann“, klein unter author im Briefkopf; fehlt ohne |
| `title` | `string` | ja | ja | Überschrift auf dem Blatt, z. B. „Rechnung“ oder „Angebot“ |
| `reference` | `null \| string` | ja | ja | Bezugszeile unter der Überschrift, etwa auf die stornierte Rechnung |
| `senderLine` | `string` | ja | ja | Kleine Absenderzeile über dem Anschriftfeld |
| `sender` | `object` | ja |  | Absender mit den Angaben des Markenprofils, das der Beleg nutzt (Einstellungen › Beleggestaltung › Markenprofile) |
| `sender.name` | `string` | ja |  | Firmenname aus den Firmendaten, wie in author |
| `sender.brand` | `null \| string` | ja |  | Marke des Markenprofils, z. B. für einen Schriftzug im Briefkopf; null ohne |
| `sender.email` | `string` | ja |  | E-Mail-Adresse, die des Markenprofils oder aus den Firmendaten |
| `sender.phone` | `null \| string` | ja |  | Telefonnummer, die des Markenprofils oder aus den Firmendaten; null ohne |
| `sender.website` | `null \| string` | ja |  | Website des Markenprofils; null ohne |
| `recipient` | `string[]` | ja | ja | Anschrift des Empfängers, eine Zeile je Eintrag |
| `meta` | `object[]` | ja | ja | Angaben rechts neben der Anschrift: Nummer, Datum, Leistungsdatum, Kundennummer, Referenzen |
| `meta[].label` | `string` | ja |  | Bezeichnung, links |
| `meta[].value` | `string` | ja |  | Wert, rechts |
| `meta[].group` | `"kerndaten" \| "referenz"` | ja |  | „kerndaten“ bei den Kerndaten (Nummer, Datum, Leistungsdatum, Kundennummer, Bestellung des Kunden …), „referenz“ bei weiteren Referenzen (unser Auftrag, Lieferschein, Leitweg-ID …), die ein Layout gesondert setzen kann |
| `payment` | `null \| string` | ja | ja | Satz zur Zahlung, etwa Fälligkeit, Skonto oder Lastschrift |
| `qr` | `null \| string` | nein |  | GiroCode als SVG; null oder fehlt, wenn keiner gedruckt wird |
| `paymentLink` | `null \| string` | nein |  | Zahlungslink aus den Firmendaten mit eingesetztem Betrag, etwa für link(); null oder fehlt, wenn keiner gedruckt wird |
| `paymentLinkQr` | `null \| string` | nein |  | Zahlungslink als QR-Code (SVG); null oder fehlt wie paymentLink |
| `paymentLinkLabel` | `null \| string` | nein |  | Beschriftung zum Zahlungslink, z. B. „Bezahlen per PayPal“; null oder fehlt ohne Zahlungslink |
| `totalAmount` | `integer` | nein |  | Gesamtbetrag als Zahl in Cent der Währung des Belegs, wie totals.gross.value bzw. auf der Mahnung total.value: 123450 für 1.234,50 €; fehlt auf dem Lieferschein |
| `footer` | `string[][]` | ja | ja | Spalten der Fußzeile, je Spalte die Zeilen als Text; eine leere Zeile der eigenen Fußzeile ist ein leerer Text und bleibt als Abstand stehen |
| `footerFormatted` | `null \| object[][][]` | ja | ja | Eigene Fußzeile mit Auszeichnungen, je Spalte und Zeile; eine leere Zeile ist ein Abschnitt mit leerem Text; null bei der automatischen Fußzeile |
| `footerFormatted[][][].text` | `string` | ja |  | Text des Abschnitts |
| `footerFormatted[][][].bold` | `boolean` | ja |  | fett |
| `footerFormatted[][][].italic` | `boolean` | ja |  | kursiv |
| `footerFormatted[][][].underline` | `boolean` | ja |  | unterstrichen |
| `footerRows` | `object[][]` | nein |  | Eigene Fußzeile je Spalte und Zeile, wenn die Werte bündig stehen (Einstellung „Werte bündig“). footer und footerFormatted enthalten dieselben Zeilen als fortlaufenden Text |
| `footerRows[][].label` | `object[]` | nein |  | Beschriftung einer Zeile mit bündigem Wert. Fehlt bei einer Zeile über die ganze Spaltenbreite |
| `footerRows[][].label[].text` | `string` | ja |  | Text des Abschnitts |
| `footerRows[][].label[].bold` | `boolean` | ja |  | fett |
| `footerRows[][].label[].italic` | `boolean` | ja |  | kursiv |
| `footerRows[][].label[].underline` | `boolean` | ja |  | unterstrichen |
| `footerRows[][].runs` | `object[]` | ja |  | Rechter Wert, wenn label vorhanden ist, sonst Inhalt über die ganze Spaltenbreite |
| `footerRows[][].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `footerRows[][].runs[].bold` | `boolean` | ja |  | fett |
| `footerRows[][].runs[].italic` | `boolean` | ja |  | kursiv |
| `footerRows[][].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `legal` | `null \| string` | ja | ja | Pflichtangaben einer GmbH oder UG (§ 35a GmbHG) in einer Zeile, Angaben getrennt durch „ · “; null ohne und wenn sie über ihre Platzhalter schon in der eigenen Fußzeile (footer) stehen |
| `accent` | `string` | ja |  | Akzentfarbe #RRGGBB |
| `palette` | `object` | ja |  | Grautöne #RRGGBB, aus der Akzentfarbe abgeleitet |
| `palette.ink` | `string` | ja |  | Text |
| `palette.muted` | `string` | ja |  | Beschriftungen |
| `palette.rule` | `string` | ja |  | Linien |
| `look` | `object` | ja |  | Einstellungen der Gestaltung |
| `look.logoHeight` | `number` | ja |  | Größte Höhe des Logos in mm |
| `look.logoWidth` | `number` | ja |  | Größte Breite des Logos in mm |
| `look.logoLeft` | `boolean` | ja |  | Logo links; false bei „rechts“ und „mitte“, look.logoPosition nennt alle drei |
| `look.logoPosition` | `"links" \| "mitte" \| "rechts"` | ja |  | Stelle des Logos im Briefkopf |
| `look.foldMarks` | `boolean` | ja |  | Falz- und Lochmarken drucken |
| `look.backgroundPages` | `"erste" \| "alle"` | ja |  | Briefpapier nur auf der ersten oder auf allen Seiten |
| `look.marginLeft` | `number` | nein |  | Linker Rand des Inhalts in mm von der Blattkante, wenn neben dem Briefpapier eigene Ränder gelten; fehlt sonst (üblich sind 25) |
| `look.marginRight` | `number` | nein |  | Rechter Rand des Inhalts in mm von der Blattkante, wie look.marginLeft; fehlt sonst (üblich sind 20) |
| `look.legalPosition` | `"layout" \| "spalte" \| "zeile"` | nein |  | Stelle von legal im Fuß: „spalte“ als eigene Spalte neben footer, je Angabe eine Zeile; „zeile“ als Zeile unter den Spalten; „layout“, wie es das Layout vorsieht. Eingebaute Layouts bekommen die Stelle aufgelöst, außer mit Randspalte (Elegant, Atelier): Die setzt legal immer selbst und bekommt die Wahl, wie sie ist |
| `look.footerAlign` | `"oben" \| "unten"` | nein |  | Spalten von footer oben oder unten bündig, für alle gemeinsam; bei „unten“ stehen die letzten Zeilen auf einer Linie. Gilt auch für die Spalte aus legal; eine Randspalte, die die Spalten untereinander setzt, braucht es nicht |
| `look.options` | `object` | nein |  | Optionen eines eingebauten Layouts, schon aufgelöst, etwa { fuss: „rechts“ }; leer bei eigenen Layouts |
| `font` | `object` | ja |  | Gewählte Schrift; Familien, wie Typst sie nennt |
| `font.regular` | `string` | ja |  | Familie für normalen Text |
| `font.medium` | `string` | ja |  | Familie für mittelfett |
| `font.semibold` | `string` | ja |  | Familie für halbfett |
| `logo` | `string` | nein |  | Dateiname des Logos neben der Vorlage, z. B. logo.png; fehlt ohne Logo |
| `background` | `string` | nein |  | PNG/JPEG-Dateiname neben der Vorlage; PDF-Briefpapier wird nach Typst unterlegt |
| `draft` | `string` | nein | ja | Vermerk über jeder Seite, wenn es ein Entwurf ist, z. B. „ENTWURF“; fehlt sonst |
| `qrPlaceholder` | `null \| string` | nein |  | Entwurf: Text im Platzhalter an der Stelle des GiroCodes; null ohne GiroCode |
| `paymentLinkPlaceholder` | `null \| string` | nein |  | Entwurf: Text im Platzhalter an der Stelle des QR-Codes zum Zahlungslink; null ohne |
| `labels` | `object` | ja |  | Beschriftungen in der Sprache des Belegs |
| `labels.columns` | `object` | ja |  | Köpfe der Positionstabelle in der Sprache des Belegs |
| `labels.columns.pos` | `string` | ja |  | Kopf der Spalte Position |
| `labels.columns.itemNumber` | `string` | ja |  | Kopf der Spalte Artikelnummer |
| `labels.columns.description` | `string` | ja |  | Kopf der Spalte Bezeichnung |
| `labels.columns.quantity` | `string` | ja |  | Kopf der Spalte Menge |
| `labels.columns.unitPrice` | `string` | ja |  | Kopf der Spalte Einzelpreis |
| `labels.columns.vat` | `string` | ja |  | Kopf der Spalte Steuersatz |
| `labels.columns.net` | `string` | ja |  | Kopf der Spalte Betrag |
| `labels.page` | `string[]` | ja |  | Teile von „Seite x von y“, z. B. ["Seite", "von"] |
| `labels.notInTotal` | `string` | nein |  | Angebot: Hinweis unter dem Betrag optionaler und alternativer Positionen, z. B. „nicht in der Angebotssumme“; fehlt sonst |
| `deliveryAddress` | `null \| object` | nein |  | Lieferanschrift, wenn sie von der des Empfängers abweicht, sonst null oder fehlt; steht auch als Zeile in meta (Gruppe „referenz“) |
| `deliveryAddress.label` | `string` | ja |  | Beschriftung, z. B. „Lieferanschrift“ |
| `deliveryAddress.lines` | `string[]` | ja |  | Name und Anschrift, je Zeile ein Eintrag |
| `itemNumbers` | `boolean` | ja |  | Spalte Artikelnummer zeigen |
| `hideVatColumn` | `boolean` | nein |  | Spalte Steuersatz weglassen (ein einziger Satz, abgewählt); fehlt auf dem Lieferschein |
| `lines` | `object[]` | ja | ja | Positionen |
| `lines[].heading` | `string` | nein |  | Überschrift über der Position, als eigene Zeile davor; gegliedert nummeriert mit der Nummer der Gruppe davor, z. B. „2. Website“; fehlt ohne |
| `lines[].pos` | `string` | ja |  | Positionsnummer, gegliedert nummeriert z. B. „2.1“ |
| `lines[].itemNumber` | `string` | ja |  | Artikelnummer; leer ohne |
| `lines[].description` | `string` | ja | ja | Bezeichnung |
| `lines[].detail` | `null \| string` | ja |  | Text zur Position ohne Auszeichnungszeichen; null ohne |
| `lines[].detailFormatted` | `null \| object[]` | ja |  | Text zur Position mit Auszeichnungen; null ohne |
| `lines[].detailFormatted[].text` | `string` | ja |  | Text des Abschnitts |
| `lines[].detailFormatted[].bold` | `boolean` | ja |  | fett |
| `lines[].detailFormatted[].italic` | `boolean` | ja |  | kursiv |
| `lines[].detailFormatted[].underline` | `boolean` | ja |  | unterstrichen |
| `lines[].detailBlocks` | `null \| object[]` | ja |  | Text zur Position in Absätzen und Listen; null ohne |
| `lines[].detailBlocks[].kind` | `"paragraph" \| "list"` | ja |  | „paragraph“ für einen Absatz, „list“ für eine Liste |
| `lines[].detailBlocks[].runs` | `object[]` | nein |  | Absatz: Text mit Auszeichnungen, Zeilenumbrüche und Leerzeilen wie eingegeben; fehlt bei einer Liste |
| `lines[].detailBlocks[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `lines[].detailBlocks[].runs[].bold` | `boolean` | ja |  | fett |
| `lines[].detailBlocks[].runs[].italic` | `boolean` | ja |  | kursiv |
| `lines[].detailBlocks[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `lines[].detailBlocks[].ordered` | `boolean` | nein |  | Liste: nummeriert; false bei einer Aufzählung; fehlt beim Absatz |
| `lines[].detailBlocks[].items` | `object[]` | nein |  | Liste: die Punkte; fehlt beim Absatz |
| `lines[].detailBlocks[].items[].marker` | `string` | ja |  | Zeichen vor dem Punkt, fertig gesetzt: „•“ oder die eingegebene Nummer mit Punkt, z. B. „10.“ |
| `lines[].detailBlocks[].items[].runs` | `object[]` | ja |  | Text des Punkts mit Auszeichnungen |
| `lines[].detailBlocks[].items[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `lines[].detailBlocks[].items[].runs[].bold` | `boolean` | ja |  | fett |
| `lines[].detailBlocks[].items[].runs[].italic` | `boolean` | ja |  | kursiv |
| `lines[].detailBlocks[].items[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `lines[].quantity` | `string` | ja | ja | Menge mit Einheit, z. B. „8 Std.“ |
| `lines[].unitPrice` | `string` | ja |  | Einzelpreis; leer auf dem Lieferschein und bei ausgeblendetem Preis |
| `lines[].rate` | `string` | ja | ja | Steuersatz, z. B. „19 %“; „–“ ohne Steuerausweis, leer auf dem Lieferschein |
| `lines[].net` | `string` | ja | ja | Betrag der Zeile, bei Bruttopreisen brutto; leer auf dem Lieferschein und bei ausgeblendetem Preis |
| `lines[].discount` | `null \| string` | nein |  | Rabatt der Position als Satz, z. B. „abzüglich 10 % Rabatt (95,00 €)“; null ohne und bei ausgeblendetem Preis |
| `lines[].tag` | `string` | nein |  | Angebot: Kennzeichen über der Bezeichnung mit dem Hinweis, etwa „Optional, nicht in der Angebotssumme“ oder „Alternative zu Pos. 1, nicht in der Angebotssumme“ |
| `lines[].kind` | `"optional" \| "alternative"` | nein |  | Angebot: Art der Position; fehlt bei einer regulären Position, die zur Summe zählt. Eine Alternative steht unter ihrer Hauptposition, `pos` trägt deren Nummer mit Buchstaben (1a) |
| `lines[].kindLabel` | `string` | nein |  | Angebot: kurze Kennzeile über der Bezeichnung, etwa „Optional“ oder „Alternative zu Pos. 1“, für Layouts, die labels.notInTotal am Betrag zeigen; fehlt wie kind bei einer regulären Position |
| `lines[].textAfter` | `string` | nein |  | Textzeile als eigene Zeile nach der Position, vor einer Zwischensumme, ohne Nummer, Menge und Preis; Text wie eingegeben, samt Auszeichnungszeichen, zum Setzen textAfterFormatted oder textAfterBlocks; fehlt ohne |
| `lines[].textAfterFormatted` | `object[]` | nein |  | Textzeile nach der Position mit Auszeichnungen; fehlt ohne |
| `lines[].textAfterFormatted[].text` | `string` | ja |  | Text des Abschnitts |
| `lines[].textAfterFormatted[].bold` | `boolean` | ja |  | fett |
| `lines[].textAfterFormatted[].italic` | `boolean` | ja |  | kursiv |
| `lines[].textAfterFormatted[].underline` | `boolean` | ja |  | unterstrichen |
| `lines[].textAfterBlocks` | `object[]` | nein |  | Textzeile nach der Position in Absätzen und Listen; fehlt ohne |
| `lines[].textAfterBlocks[].kind` | `"paragraph" \| "list"` | ja |  | „paragraph“ für einen Absatz, „list“ für eine Liste |
| `lines[].textAfterBlocks[].runs` | `object[]` | nein |  | Absatz: Text mit Auszeichnungen, Zeilenumbrüche und Leerzeilen wie eingegeben; fehlt bei einer Liste |
| `lines[].textAfterBlocks[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `lines[].textAfterBlocks[].runs[].bold` | `boolean` | ja |  | fett |
| `lines[].textAfterBlocks[].runs[].italic` | `boolean` | ja |  | kursiv |
| `lines[].textAfterBlocks[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `lines[].textAfterBlocks[].ordered` | `boolean` | nein |  | Liste: nummeriert; false bei einer Aufzählung; fehlt beim Absatz |
| `lines[].textAfterBlocks[].items` | `object[]` | nein |  | Liste: die Punkte; fehlt beim Absatz |
| `lines[].textAfterBlocks[].items[].marker` | `string` | ja |  | Zeichen vor dem Punkt, fertig gesetzt: „•“ oder die eingegebene Nummer mit Punkt, z. B. „10.“ |
| `lines[].textAfterBlocks[].items[].runs` | `object[]` | ja |  | Text des Punkts mit Auszeichnungen |
| `lines[].textAfterBlocks[].items[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `lines[].textAfterBlocks[].items[].runs[].bold` | `boolean` | ja |  | fett |
| `lines[].textAfterBlocks[].items[].runs[].italic` | `boolean` | ja |  | kursiv |
| `lines[].textAfterBlocks[].items[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `lines[].subtotal` | `object` | nein |  | Zwischensumme als eigene Zeile nach der Position: Summe der Beträge seit der vorigen, auch ausgeblendeter; fehlt ohne und auf dem Lieferschein |
| `lines[].subtotal.label` | `string` | ja |  | Bezeichnung, links |
| `lines[].subtotal.value` | `string` | ja |  | Wert, rechts |
| `totals` | `null \| object` | ja | ja | Summenblock; null auf dem Lieferschein |
| `totals.rows` | `object[]` | ja |  | Zeilen über dem Gesamtbetrag: Rabatt, Summe netto, Umsatzsteuer je Satz |
| `totals.rows[].label` | `string` | ja |  | Bezeichnung, links |
| `totals.rows[].value` | `string` | ja |  | Wert, rechts |
| `totals.gross` | `object` | ja |  | Gesamtbetrag |
| `totals.gross.label` | `string` | ja |  | Bezeichnung, links |
| `totals.gross.value` | `string` | ja |  | Wert, rechts |
| `totals.included` | `null \| object` | nein |  | Bruttopreise: enthaltenes Netto und Umsatzsteuer je Satz; null bei Nettopreisen |
| `totals.included.label` | `string` | ja |  | Überschrift, z. B. „darin enthalten“ |
| `totals.included.rows` | `object[]` | ja |  | Enthaltenes Netto und Umsatzsteuer je Satz |
| `totals.included.rows[].label` | `string` | ja |  | Bezeichnung, links |
| `totals.included.rows[].value` | `string` | ja |  | Wert, rechts |
| `totals.euroTax` | `null \| object` | nein |  | Fremdwährung: Umsatzsteuer in Euro (§ 14 Abs. 4 Nr. 8 UStG); null in Euro |
| `totals.euroTax.label` | `string` | ja |  | Überschrift mit dem Kurs |
| `totals.euroTax.rows` | `object[]` | ja |  | Umsatzsteuer in Euro je Satz, bei mehreren Sätzen auch gesamt |
| `totals.euroTax.rows[].label` | `string` | ja |  | Bezeichnung, links |
| `totals.euroTax.rows[].value` | `string` | ja |  | Wert, rechts |
| `taxNote` | `null \| string` | ja | ja | Feste Hinweise unter den Summen: ohne Steuerausweis (etwa Kleinunternehmer, Reverse Charge), zur Aufbewahrung privater Grundstücksleistungen und zum Anteil der Arbeits-, Maschinen- und Fahrtkosten (§ 35a EStG); null ohne |
| `intro` | `null \| string` | nein |  | Einleitung über den Positionen ohne Auszeichnungszeichen; null ohne, fehlt auf dem Lieferschein |
| `introFormatted` | `null \| object[]` | nein |  | Einleitung mit Auszeichnungen; null ohne, fehlt auf dem Lieferschein |
| `introFormatted[].text` | `string` | ja |  | Text des Abschnitts |
| `introFormatted[].bold` | `boolean` | ja |  | fett |
| `introFormatted[].italic` | `boolean` | ja |  | kursiv |
| `introFormatted[].underline` | `boolean` | ja |  | unterstrichen |
| `note` | `null \| string` | ja |  | Hinweis unter den Summen ohne Auszeichnungszeichen; null ohne |
| `noteFormatted` | `null \| object[]` | ja |  | Hinweis mit Auszeichnungen; null ohne |
| `noteFormatted[].text` | `string` | ja |  | Text des Abschnitts |
| `noteFormatted[].bold` | `boolean` | ja |  | fett |
| `noteFormatted[].italic` | `boolean` | ja |  | kursiv |
| `noteFormatted[].underline` | `boolean` | ja |  | unterstrichen |
| `introBlocks` | `null \| object[]` | nein |  | Einleitung in Absätzen und Listen; null ohne, fehlt auf dem Lieferschein |
| `introBlocks[].kind` | `"paragraph" \| "list"` | ja |  | „paragraph“ für einen Absatz, „list“ für eine Liste |
| `introBlocks[].runs` | `object[]` | nein |  | Absatz: Text mit Auszeichnungen, Zeilenumbrüche und Leerzeilen wie eingegeben; fehlt bei einer Liste |
| `introBlocks[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `introBlocks[].runs[].bold` | `boolean` | ja |  | fett |
| `introBlocks[].runs[].italic` | `boolean` | ja |  | kursiv |
| `introBlocks[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `introBlocks[].ordered` | `boolean` | nein |  | Liste: nummeriert; false bei einer Aufzählung; fehlt beim Absatz |
| `introBlocks[].items` | `object[]` | nein |  | Liste: die Punkte; fehlt beim Absatz |
| `introBlocks[].items[].marker` | `string` | ja |  | Zeichen vor dem Punkt, fertig gesetzt: „•“ oder die eingegebene Nummer mit Punkt, z. B. „10.“ |
| `introBlocks[].items[].runs` | `object[]` | ja |  | Text des Punkts mit Auszeichnungen |
| `introBlocks[].items[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `introBlocks[].items[].runs[].bold` | `boolean` | ja |  | fett |
| `introBlocks[].items[].runs[].italic` | `boolean` | ja |  | kursiv |
| `introBlocks[].items[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `noteBlocks` | `null \| object[]` | ja |  | Hinweis in Absätzen und Listen; null ohne |
| `noteBlocks[].kind` | `"paragraph" \| "list"` | ja |  | „paragraph“ für einen Absatz, „list“ für eine Liste |
| `noteBlocks[].runs` | `object[]` | nein |  | Absatz: Text mit Auszeichnungen, Zeilenumbrüche und Leerzeilen wie eingegeben; fehlt bei einer Liste |
| `noteBlocks[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `noteBlocks[].runs[].bold` | `boolean` | ja |  | fett |
| `noteBlocks[].runs[].italic` | `boolean` | ja |  | kursiv |
| `noteBlocks[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `noteBlocks[].ordered` | `boolean` | nein |  | Liste: nummeriert; false bei einer Aufzählung; fehlt beim Absatz |
| `noteBlocks[].items` | `object[]` | nein |  | Liste: die Punkte; fehlt beim Absatz |
| `noteBlocks[].items[].marker` | `string` | ja |  | Zeichen vor dem Punkt, fertig gesetzt: „•“ oder die eingegebene Nummer mit Punkt, z. B. „10.“ |
| `noteBlocks[].items[].runs` | `object[]` | ja |  | Text des Punkts mit Auszeichnungen |
| `noteBlocks[].items[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `noteBlocks[].items[].runs[].bold` | `boolean` | ja |  | fett |
| `noteBlocks[].items[].runs[].italic` | `boolean` | ja |  | kursiv |
| `noteBlocks[].items[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `plan` | `null \| object` | nein |  | Angebot und Auftragsbestätigung: Zahlungsplan; null ohne |
| `plan.title` | `string` | ja |  | Überschrift des Zahlungsplans |
| `plan.columns` | `object` | ja |  | Spaltenköpfe |
| `plan.columns.label` | `string` | ja |  | Kopf der Spalte Bezeichnung |
| `plan.columns.due` | `string` | ja |  | Kopf der Spalte Fälligkeit |
| `plan.columns.share` | `string` | ja |  | Kopf der Spalte Anteil |
| `plan.columns.amount` | `string` | ja |  | Kopf der Spalte Betrag |
| `plan.rows` | `object[]` | ja |  | Zeilen des Plans |
| `plan.rows[].label` | `string` | ja |  | Bezeichnung |
| `plan.rows[].due` | `string` | ja |  | Fälligkeit |
| `plan.rows[].share` | `string` | ja |  | Anteil |
| `plan.rows[].amount` | `string` | ja |  | Betrag |
| `noPrices` | `boolean` | nein |  | Lieferschein: Positionen ohne Preise |
| `signature` | `object` | nein |  | Lieferschein: Feld für die Unterschrift |
| `signature.text` | `string` | ja |  | Satz zur Empfangsbestätigung |
| `signature.label` | `string` | ja |  | Beschriftung unter der Unterschriftslinie |

### Mahnung

| Feld | Typ | Immer da | Pflicht im Layout | Bedeutung |
| --- | --- | --- | --- | --- |
| `docTitle` | `string` | ja |  | Titel des PDF-Dokuments, z. B. „Rechnung 2026-001“ |
| `author` | `string` | ja |  | Verfasser im PDF, der Firmenname |
| `authorAddition` | `string` | nein |  | Namenszusatz der Firma, z. B. „Inh. Max Mustermann“, klein unter author im Briefkopf; fehlt ohne |
| `title` | `string` | ja | ja | Überschrift auf dem Blatt, z. B. „Rechnung“ oder „Angebot“ |
| `reference` | `null \| string` | ja |  | Bezugszeile unter der Überschrift, etwa auf die stornierte Rechnung |
| `senderLine` | `string` | ja | ja | Kleine Absenderzeile über dem Anschriftfeld |
| `sender` | `object` | ja |  | Absender mit den Angaben des Markenprofils, das der Beleg nutzt (Einstellungen › Beleggestaltung › Markenprofile) |
| `sender.name` | `string` | ja |  | Firmenname aus den Firmendaten, wie in author |
| `sender.brand` | `null \| string` | ja |  | Marke des Markenprofils, z. B. für einen Schriftzug im Briefkopf; null ohne |
| `sender.email` | `string` | ja |  | E-Mail-Adresse, die des Markenprofils oder aus den Firmendaten |
| `sender.phone` | `null \| string` | ja |  | Telefonnummer, die des Markenprofils oder aus den Firmendaten; null ohne |
| `sender.website` | `null \| string` | ja |  | Website des Markenprofils; null ohne |
| `recipient` | `string[]` | ja | ja | Anschrift des Empfängers, eine Zeile je Eintrag |
| `meta` | `object[]` | ja | ja | Angaben rechts neben der Anschrift: Nummer, Datum, Leistungsdatum, Kundennummer, Referenzen |
| `meta[].label` | `string` | ja |  | Bezeichnung, links |
| `meta[].value` | `string` | ja |  | Wert, rechts |
| `meta[].group` | `"kerndaten" \| "referenz"` | ja |  | „kerndaten“ bei den Kerndaten (Nummer, Datum, Leistungsdatum, Kundennummer, Bestellung des Kunden …), „referenz“ bei weiteren Referenzen (unser Auftrag, Lieferschein, Leitweg-ID …), die ein Layout gesondert setzen kann |
| `payment` | `null \| string` | ja |  | Satz zur Zahlung, etwa Fälligkeit, Skonto oder Lastschrift |
| `qr` | `null \| string` | nein |  | GiroCode als SVG; null oder fehlt, wenn keiner gedruckt wird |
| `paymentLink` | `null \| string` | nein |  | Zahlungslink aus den Firmendaten mit eingesetztem Betrag, etwa für link(); null oder fehlt, wenn keiner gedruckt wird |
| `paymentLinkQr` | `null \| string` | nein |  | Zahlungslink als QR-Code (SVG); null oder fehlt wie paymentLink |
| `paymentLinkLabel` | `null \| string` | nein |  | Beschriftung zum Zahlungslink, z. B. „Bezahlen per PayPal“; null oder fehlt ohne Zahlungslink |
| `totalAmount` | `integer` | nein |  | Gesamtbetrag als Zahl in Cent der Währung des Belegs, wie totals.gross.value bzw. auf der Mahnung total.value: 123450 für 1.234,50 €; fehlt auf dem Lieferschein |
| `footer` | `string[][]` | ja | ja | Spalten der Fußzeile, je Spalte die Zeilen als Text; eine leere Zeile der eigenen Fußzeile ist ein leerer Text und bleibt als Abstand stehen |
| `footerFormatted` | `null \| object[][][]` | ja | ja | Eigene Fußzeile mit Auszeichnungen, je Spalte und Zeile; eine leere Zeile ist ein Abschnitt mit leerem Text; null bei der automatischen Fußzeile |
| `footerFormatted[][][].text` | `string` | ja |  | Text des Abschnitts |
| `footerFormatted[][][].bold` | `boolean` | ja |  | fett |
| `footerFormatted[][][].italic` | `boolean` | ja |  | kursiv |
| `footerFormatted[][][].underline` | `boolean` | ja |  | unterstrichen |
| `footerRows` | `object[][]` | nein |  | Eigene Fußzeile je Spalte und Zeile, wenn die Werte bündig stehen (Einstellung „Werte bündig“). footer und footerFormatted enthalten dieselben Zeilen als fortlaufenden Text |
| `footerRows[][].label` | `object[]` | nein |  | Beschriftung einer Zeile mit bündigem Wert. Fehlt bei einer Zeile über die ganze Spaltenbreite |
| `footerRows[][].label[].text` | `string` | ja |  | Text des Abschnitts |
| `footerRows[][].label[].bold` | `boolean` | ja |  | fett |
| `footerRows[][].label[].italic` | `boolean` | ja |  | kursiv |
| `footerRows[][].label[].underline` | `boolean` | ja |  | unterstrichen |
| `footerRows[][].runs` | `object[]` | ja |  | Rechter Wert, wenn label vorhanden ist, sonst Inhalt über die ganze Spaltenbreite |
| `footerRows[][].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `footerRows[][].runs[].bold` | `boolean` | ja |  | fett |
| `footerRows[][].runs[].italic` | `boolean` | ja |  | kursiv |
| `footerRows[][].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `legal` | `null \| string` | ja | ja | Pflichtangaben einer GmbH oder UG (§ 35a GmbHG) in einer Zeile, Angaben getrennt durch „ · “; null ohne und wenn sie über ihre Platzhalter schon in der eigenen Fußzeile (footer) stehen |
| `accent` | `string` | ja |  | Akzentfarbe #RRGGBB |
| `palette` | `object` | ja |  | Grautöne #RRGGBB, aus der Akzentfarbe abgeleitet |
| `palette.ink` | `string` | ja |  | Text |
| `palette.muted` | `string` | ja |  | Beschriftungen |
| `palette.rule` | `string` | ja |  | Linien |
| `look` | `object` | ja |  | Einstellungen der Gestaltung |
| `look.logoHeight` | `number` | ja |  | Größte Höhe des Logos in mm |
| `look.logoWidth` | `number` | ja |  | Größte Breite des Logos in mm |
| `look.logoLeft` | `boolean` | ja |  | Logo links; false bei „rechts“ und „mitte“, look.logoPosition nennt alle drei |
| `look.logoPosition` | `"links" \| "mitte" \| "rechts"` | ja |  | Stelle des Logos im Briefkopf |
| `look.foldMarks` | `boolean` | ja |  | Falz- und Lochmarken drucken |
| `look.backgroundPages` | `"erste" \| "alle"` | ja |  | Briefpapier nur auf der ersten oder auf allen Seiten |
| `look.marginLeft` | `number` | nein |  | Linker Rand des Inhalts in mm von der Blattkante, wenn neben dem Briefpapier eigene Ränder gelten; fehlt sonst (üblich sind 25) |
| `look.marginRight` | `number` | nein |  | Rechter Rand des Inhalts in mm von der Blattkante, wie look.marginLeft; fehlt sonst (üblich sind 20) |
| `look.legalPosition` | `"layout" \| "spalte" \| "zeile"` | nein |  | Stelle von legal im Fuß: „spalte“ als eigene Spalte neben footer, je Angabe eine Zeile; „zeile“ als Zeile unter den Spalten; „layout“, wie es das Layout vorsieht. Eingebaute Layouts bekommen die Stelle aufgelöst, außer mit Randspalte (Elegant, Atelier): Die setzt legal immer selbst und bekommt die Wahl, wie sie ist |
| `look.footerAlign` | `"oben" \| "unten"` | nein |  | Spalten von footer oben oder unten bündig, für alle gemeinsam; bei „unten“ stehen die letzten Zeilen auf einer Linie. Gilt auch für die Spalte aus legal; eine Randspalte, die die Spalten untereinander setzt, braucht es nicht |
| `look.options` | `object` | nein |  | Optionen eines eingebauten Layouts, schon aufgelöst, etwa { fuss: „rechts“ }; leer bei eigenen Layouts |
| `font` | `object` | ja |  | Gewählte Schrift; Familien, wie Typst sie nennt |
| `font.regular` | `string` | ja |  | Familie für normalen Text |
| `font.medium` | `string` | ja |  | Familie für mittelfett |
| `font.semibold` | `string` | ja |  | Familie für halbfett |
| `logo` | `string` | nein |  | Dateiname des Logos neben der Vorlage, z. B. logo.png; fehlt ohne Logo |
| `background` | `string` | nein |  | PNG/JPEG-Dateiname neben der Vorlage; PDF-Briefpapier wird nach Typst unterlegt |
| `draft` | `string` | nein | ja | Vermerk über jeder Seite, wenn es ein Entwurf ist, z. B. „ENTWURF“; fehlt sonst |
| `qrPlaceholder` | `null \| string` | nein |  | Entwurf: Text im Platzhalter an der Stelle des GiroCodes; null ohne GiroCode |
| `paymentLinkPlaceholder` | `null \| string` | nein |  | Entwurf: Text im Platzhalter an der Stelle des QR-Codes zum Zahlungslink; null ohne |
| `salutation` | `string` | ja |  | „Sehr geehrte Damen und Herren,“, wenn die Zeile darunter ohne Leerraum mit Text beginnt; sonst leer, jede Anrede steht dann in intro |
| `intro` | `string` | ja | ja | Einleitung ohne Auszeichnungszeichen |
| `introFormatted` | `object[]` | ja | ja | Einleitung mit Auszeichnungen |
| `introFormatted[].text` | `string` | ja |  | Text des Abschnitts |
| `introFormatted[].bold` | `boolean` | ja |  | fett |
| `introFormatted[].italic` | `boolean` | ja |  | kursiv |
| `introFormatted[].underline` | `boolean` | ja |  | unterstrichen |
| `introBlocks` | `object[]` | ja | ja | Einleitung in Absätzen und Listen |
| `introBlocks[].kind` | `"paragraph" \| "list"` | ja |  | „paragraph“ für einen Absatz, „list“ für eine Liste |
| `introBlocks[].runs` | `object[]` | nein |  | Absatz: Text mit Auszeichnungen, Zeilenumbrüche und Leerzeilen wie eingegeben; fehlt bei einer Liste |
| `introBlocks[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `introBlocks[].runs[].bold` | `boolean` | ja |  | fett |
| `introBlocks[].runs[].italic` | `boolean` | ja |  | kursiv |
| `introBlocks[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `introBlocks[].ordered` | `boolean` | nein |  | Liste: nummeriert; false bei einer Aufzählung; fehlt beim Absatz |
| `introBlocks[].items` | `object[]` | nein |  | Liste: die Punkte; fehlt beim Absatz |
| `introBlocks[].items[].marker` | `string` | ja |  | Zeichen vor dem Punkt, fertig gesetzt: „•“ oder die eingegebene Nummer mit Punkt, z. B. „10.“ |
| `introBlocks[].items[].runs` | `object[]` | ja |  | Text des Punkts mit Auszeichnungen |
| `introBlocks[].items[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `introBlocks[].items[].runs[].bold` | `boolean` | ja |  | fett |
| `introBlocks[].items[].runs[].italic` | `boolean` | ja |  | kursiv |
| `introBlocks[].items[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `invoices` | `object[]` | ja | ja | Gemahnte Rechnungen |
| `invoices[].number` | `string` | ja |  | Rechnungsnummer |
| `invoices[].date` | `string` | ja |  | Rechnungsdatum |
| `invoices[].due` | `string` | ja |  | Fällig seit |
| `invoices[].open` | `string` | ja |  | Offener Betrag |
| `invoiceLabels` | `object` | nein |  | Tabellenkopf über invoices[].number und invoices[].date; bei einer erhaltenen Gutschrift nennt er diese |
| `invoiceLabels.number` | `string` | ja |  | Rechnung oder Gutschrift |
| `invoiceLabels.date` | `string` | ja |  | Rechnungsdatum oder Gutschriftdatum |
| `rows` | `object[]` | ja | ja | Forderung: offener Betrag, Gebühren, Pauschale, Zinsen |
| `rows[].label` | `string` | ja |  | Bezeichnung, links |
| `rows[].value` | `string` | ja |  | Wert, rechts |
| `total` | `object` | ja | ja | Zu zahlen |
| `total.label` | `string` | ja |  | Bezeichnung, links |
| `total.value` | `string` | ja |  | Wert, rechts |
| `paymentDetails` | `object` | nein |  | Zahlungsanweisung als einzelne Felder |
| `paymentDetails.amount` | `string` | ja |  | Zahlbetrag einschließlich angesetzter Kosten, wie total.value |
| `paymentDetails.dueDate` | `string` | ja |  | Neue Zahlungsfrist der Mahnung |
| `paymentDetails.reference` | `string` | ja |  | Verwendungszweck, wie im GiroCode |
| `paymentDetails.accountHolder` | `string` | ja |  | Kontoinhaber, ersatzweise Firmenname |
| `paymentDetails.bank` | `string` | ja |  | Name der Bank, leer ohne Angabe |
| `paymentDetails.iban` | `string` | ja |  | IBAN in Vierergruppen, leer ohne Angabe |
| `paymentDetails.bic` | `string` | ja |  | BIC, leer ohne Angabe |
| `paymentHistory` | `object[]` | nein |  | Zugeordnete Bank- und Barzahlungen nach Datum, ohne Gegenzeilen; keine Verrechnungen oder Ausbuchungen |
| `paymentHistory[].date` | `string` | ja |  | Buchungsdatum der Bankzahlung bzw. Datum der Bareinnahme |
| `paymentHistory[].amount` | `string` | ja |  | Zugeordneter Zahlbetrag; Erstattung negativ |
| `paymentHistory[].effect` | `null \| string` | ja |  | Wirkung auf die Forderung: Zahlung negativ, Erstattung positiv; null bei Aufhebung |
| `paymentHistory[].method` | `string` | ja |  | Zahlungsweg: Bank oder Bar |
| `paymentHistory[].note` | `string` | ja |  | Bank: Name der Gegenpartei; Bar: Buchungstext |
| `paymentHistory[].reversed` | `boolean` | ja |  | Bankzuordnung aufgehoben bzw. Bareinnahme storniert |
| `claimDetails` | `object` | nein |  | Forderungsbestandteile aus der bestehenden Berechnung; keine neue Berechnung im Layout |
| `claimDetails.originalAmount` | `null \| string` | ja |  | Bruttobetrag der gemahnten Rechnung; null, wenn der Aufrufer ihn nicht liefert |
| `claimDetails.openAmount` | `string` | ja |  | Aktueller offener Betrag nach Zahlungen, Korrekturen und sonstigem Ausgleich |
| `claimDetails.fee` | `null \| string` | ja |  | Angesetzte Mahngebühr nach Anrechnung auf die Pauschale; null ohne |
| `claimDetails.flatFee` | `null \| string` | ja |  | Angesetzte Verzugspauschale; null ohne |
| `claimDetails.interest` | `null \| string` | ja |  | Berechnete Verzugszinsen; null ohne |
| `claimDetails.interestRate` | `null \| string` | ja |  | Jährlicher Zinssatz mit Prozentzeichen; null ohne Zinsen |
| `claimDetails.interestDays` | `string` | ja |  | Anzahl der Zinstage |
| `claimDetails.invoiceDueDate` | `string` | ja |  | Fälligkeit der Rechnung |
| `claimDetails.calculatedOn` | `string` | ja |  | Datum der Mahnung und Zinsberechnung |
| `closing` | `string` | ja | ja | Schlusstext ohne Auszeichnungszeichen |
| `closingFormatted` | `object[]` | ja | ja | Schlusstext mit Auszeichnungen |
| `closingFormatted[].text` | `string` | ja |  | Text des Abschnitts |
| `closingFormatted[].bold` | `boolean` | ja |  | fett |
| `closingFormatted[].italic` | `boolean` | ja |  | kursiv |
| `closingFormatted[].underline` | `boolean` | ja |  | unterstrichen |
| `closingBlocks` | `object[]` | ja | ja | Schlusstext in Absätzen und Listen |
| `closingBlocks[].kind` | `"paragraph" \| "list"` | ja |  | „paragraph“ für einen Absatz, „list“ für eine Liste |
| `closingBlocks[].runs` | `object[]` | nein |  | Absatz: Text mit Auszeichnungen, Zeilenumbrüche und Leerzeilen wie eingegeben; fehlt bei einer Liste |
| `closingBlocks[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `closingBlocks[].runs[].bold` | `boolean` | ja |  | fett |
| `closingBlocks[].runs[].italic` | `boolean` | ja |  | kursiv |
| `closingBlocks[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `closingBlocks[].ordered` | `boolean` | nein |  | Liste: nummeriert; false bei einer Aufzählung; fehlt beim Absatz |
| `closingBlocks[].items` | `object[]` | nein |  | Liste: die Punkte; fehlt beim Absatz |
| `closingBlocks[].items[].marker` | `string` | ja |  | Zeichen vor dem Punkt, fertig gesetzt: „•“ oder die eingegebene Nummer mit Punkt, z. B. „10.“ |
| `closingBlocks[].items[].runs` | `object[]` | ja |  | Text des Punkts mit Auszeichnungen |
| `closingBlocks[].items[].runs[].text` | `string` | ja |  | Text des Abschnitts |
| `closingBlocks[].items[].runs[].bold` | `boolean` | ja |  | fett |
| `closingBlocks[].items[].runs[].italic` | `boolean` | ja |  | kursiv |
| `closingBlocks[].items[].runs[].underline` | `boolean` | ja |  | unterstrichen |
| `greeting` | `string` | ja |  | Gruß und Firmenname, mit Zeilenumbruch |

### Einstellungen der Gestaltung

Diese Einstellungen unter Einstellungen › Beleggestaltung kommen nur über ihr Feld aufs Blatt. Nennt das zugeordnete Layout keines der Felder, deaktiviert Haben die Einstellung, sobald sie auf keinen Beleg mehr wirkt, und sagt im Hinweis daneben, welches Layout welches Feld nicht verwendet. Wirkt sie noch auf andere Belegarten, bleibt sie an, und der Hinweis nennt die Belegarten, auf die sie nicht wirkt. Gesucht wird wie bei den Pflichtfeldern der letzte Teil des Namens im Quelltext (`look.foldMarks` → `foldMarks`); auch ein Kommentar oder eine Variable dieses Namens zählt als verwendet. Akzentfarbe und Logo bleiben immer an, denn Entgeltabrechnung und Steuerbescheinigung setzt Haben stets mit dem eingebauten Layout. „Mitte“ bei der Stelle des Logos folgt derselben Regel: Liest ein Layout nur `look.logoLeft`, steht das Logo dort rechts, und Haben graut „Mitte“ aus, sobald kein Beleg es mehr mittig setzt. Kundennummer und Fußzeile stehen in Pflichtfeldern (`meta`, `footer`) und fehlen deshalb hier.

| Einstellung | Feld | Belegarten |
| --- | --- | --- |
| Akzentfarbe | `accent` oder `palette` | alle |
| Schrift | `font` | alle |
| Logo | `logo` | alle |
| Größe des Logos | `look.logoHeight` oder `look.logoWidth` | alle |
| Stelle des Logos | `look.logoLeft` oder `look.logoPosition` | alle |
| Stelle des Logos „Mitte“ | `look.logoPosition` | alle |
| Falz- und Lochmarken | `look.foldMarks` | alle |
| GiroCode | `qr` | Rechnung, Storno und Korrektur; Mahnung |
| Zahlungslink | `paymentLink` oder `paymentLinkQr` | Rechnung, Storno und Korrektur; Mahnung |
| Artikelnummer | `itemNumbers` | Rechnung, Storno und Korrektur; Angebot; Auftragsbestätigung; Lieferschein |
| Spalte USt je Position | `hideVatColumn` | Rechnung, Storno und Korrektur; Angebot; Auftragsbestätigung |
| Briefpapier | `background` | alle |
| Seiten mit Briefpapier | `look.backgroundPages` | alle |
| Rand links und rechts | `look.marginLeft` oder `look.marginRight` | alle |
| Registerangaben | `look.legalPosition` | alle |
| Spalten ausrichten | `look.footerAlign` | alle |
| Werte bündig | `footerRows` | alle |
