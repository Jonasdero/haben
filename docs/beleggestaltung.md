---
title: "Beleggestaltung in Haben: Logo, Farbe, Briefpapier und Layouts"
description: >-
  Wie Rechnungen, Angebote und Mahnungen aussehen: Logo, Akzentfarbe, Schrift, Briefpapier,
  Fußzeile und die eingebauten Layouts mit ihren Optionen.
---

# Beleggestaltung

Wie Rechnungen, Angebote, Auftragsbestätigungen, Lieferscheine und Mahnungen aussehen: Logo, Farbe, Schrift, Briefpapier, Fußzeile und Layout. Alles hier gilt für das, was ab dann erzeugt wird, auch für Mahnung, Auftragsbestätigung und Lieferschein zu älteren Belegen; schon festgeschriebene PDFs bleiben unverändert. Jede Änderung steht im Änderungsprotokoll, bei Logo und Briefpapier mit SHA-256, aber ohne die Bilddaten.

## Logo

Unter **Einstellungen › Beleggestaltung › Logo und Blatt** oder über das Zahnrad in der [Vorschau](rechnungen.md#vorschau) lädst du dein Logo hoch, als PNG (gern mit transparentem Hintergrund) oder JPEG bis 1 MB.

- Es steht oben im Briefkopf von Rechnungen, Angeboten und Mahnungen, ohne Verzerrung; Größe und Stelle legst du unter [Logo und Blatt](#logo-und-blatt) fest. Es wird sofort gespeichert; **Entfernen** fragt vorher nach.
- Die Vorschau bei Rechnung, Angebot und Mahnung zeigt es ebenfalls.

## Akzentfarbe

Unter **Einstellungen › Beleggestaltung › Akzentfarbe** stellst du die Farbe der Spaltenköpfe und Linien ein, etwa passend zu deinem Logo. Ab Werk ist **Farbe des Layouts** an: Das [Layout](#layouts) bestimmt die Farbe, Atelier ein Gold, alle anderen das Grün `#1F6F5C`. Übernimmst du eine eigene Farbe, gilt sie für alle Layouts, bis du **Farbe des Layouts** wieder einschaltest.

- Text, Linien und Fußzeile stehen in Grautönen mit dem Farbton der Akzentfarbe, bei Blau also leicht bläulich.
- Du wählst sie mit dem Farbfeld oder trägst sie als Hex-Wert in der Form `#RRGGBB` ein, hier wie in der Spalte **Gestaltung** der [Vorschau](rechnungen.md#vorschau). Dort stehen zusätzlich Vorschläge; mit **Schwarz** sind die Belege ohne Farbe, die Grautöne neutral. **Auf Standard zurücksetzen** stellt das Grün wieder her und schaltet wie jede eigene Farbe **Farbe des Layouts** aus.
- Die Vorschau im Editor zeigt sie ebenfalls.
- Ist eine eigene Farbe auf weißem Papier schwer zu lesen (Kontrast unter 4,5 : 1 nach WCAG), weist Haben darauf hin. Speichern geht trotzdem; eine dunklere Variante des Logo-Farbtons liest sich besser.

## Logo und Blatt

Unter **Einstellungen › Beleggestaltung › Logo und Blatt** oder über das Zahnrad in der [Vorschau](rechnungen.md#vorschau) legst du fest, wie das Blatt aussieht.

| Einstellung | Bedeutung |
| --- | --- |
| Schrift | **Wie im Layout** (ab Werk; jedes Layout bringt seine Schrift mit), ohne Serifen IBM Plex Sans, Source Sans 3, Fira Sans, Figtree, Inter, Libre Franklin oder Nunito Sans, mit Serifen IBM Plex Serif, Literata oder Lora; im PDF eingebettet, wie PDF/A es verlangt. In der Vorschau zeigt das Blatt die Schrift unter der Maus oder den Pfeiltasten zur Probe; gespeichert wird nur die gewählte |
| Logo S, M, L | Höchstens 12 × 40 mm, 18 × 60 mm (ab Werk) oder 24 × 80 mm; auch L endet über dem Anschriftfeld |
| Logo links, Mitte, rechts | Stelle im Briefkopf; „Mitte“ steht mittig auf dem Blatt. Elegant mit Fuß in der Randspalte kennt keine Mitte und setzt das Logo dann rechts; in der Vorschau ist „Mitte“ dort aus. |
| Falz- und Lochmarken | Striche am linken Rand für den Fensterumschlag nach DIN 5008 |
| GiroCode | QR-Code für die Überweisung, auf Rechnung und Mahnung |
| Kundennummer | Nur auf dem Blatt; das XML der E-Rechnung nennt sie weiter |
| Artikelnummer | Spalte „Art.-Nr.“, sobald eine Position eine Nummer hat; nur auf dem Blatt, das XML der E-Rechnung nennt sie weiter (bei einer Position ohne Preis in der Beschreibung ihrer Pauschale) |
| Spalte USt je Position | Entfällt nur, wenn alle Positionen denselben Steuersatz haben; bei mehreren Sätzen bleibt sie stehen |

In den eingebauten Layouts bleiben lange Bezeichnungen und Beschreibungen in der Positionsspalte. URLs und Dateinamen brechen bevorzugt nach Punkten, Schrägstrichen, Bindestrichen oder dem @-Zeichen um. Nur wenn ein Teil allein zu breit ist, wird er innerhalb des Teils umgebrochen.

Lange Kennungen in Einleitung, Schlusstext und Positionsüberschriften brechen am Textrand um. Auch eine lange Artikelnummer lässt der Beschreibung und den Beträgen Platz. Auf Mahnungen bleibt die Rechnungsnummer im Kopf, im Rechnungsbezug, in der Tabelle und im Zahlungstext vollständig lesbar.

Pflichtangaben und Summen lassen sich hier nicht ausblenden; zur Fußzeile auf dem Briefpapier siehe [Briefpapier](#briefpapier).

## Briefpapier

Unter **Einstellungen › Beleggestaltung › Briefpapier** legst du ein Bild hinter den Beleg, etwa deinen gedruckten Briefbogen als Scan.

- Es geht PNG, JPEG oder PDF bis 2 MB, am besten im Format A4 hochkant mit mindestens 1240 × 1754 Pixeln. Ein abweichendes Seitenverhältnis wird beschnitten, damit die Seite voll bedeckt ist.
- Von einem PDF nimmt Haben die erste Seite und wandelt sie mit 200 dpi in ein Bild um, denn die Belege sind PDF/A-3 und können kein PDF einbetten. Beschädigte Dateien und Bilder im Farbraum CMYK lehnt Haben ab, weil sich aus ihnen kein PDF/A erzeugen lässt; speichere sie als RGB.
- **Erste Seite** (ab Werk) oder **Alle Seiten** legt fest, wo es erscheint. Die Vorschau zeigt es genauso, auf jeder Seite des Belegs.
- Logo und Falzmarken liegen über dem Bild. Hat dein Briefbogen schon ein Logo, entferne das hochgeladene.
- Trägt dein Briefbogen auch den Fuß, schalte **Fußzeile steht auf dem Briefpapier** ein. Haben fragt nach, denn dann druckt es nur noch die Seitenzahl: Steuernummer oder USt-IdNr. muss auf dem Briefpapier stehen (§ 14 Abs. 4 Nr. 2 UStG), bei Reverse Charge und innergemeinschaftlicher Lieferung die USt-IdNr. (§ 14a UStG), bei GmbH und UG auch die Angaben nach § 35a GmbHG. Prüfen kann Haben das im Bild nicht. Entfernst du das Briefpapier (nach einer Rückfrage), druckt Haben die Fußzeile wieder.

## Fußzeile

Unter **Einstellungen › Beleggestaltung › Fußzeile** schaltest du von der automatischen Fußzeile auf eigene Spalten um. Ab Werk setzt Haben sie aus den Firmendaten zusammen: Kontakt, Bank, Steuernummern und WEEE-Reg.-Nr., bei GmbH und UG dazu die Registerangaben. Die Anschrift darin, auch in den Platzhaltern eigener Spalten, ist die [abweichende Postanschrift](einrichtung.md#abweichende-postanschrift), wenn eine eingetragen ist. Schaltest du die eigene Fußzeile aus, bleiben deine Spalten gespeichert und sind beim Einschalten wieder da. Unten in der Karte siehst du, wie die Fußzeile auf der Rechnung steht, auch ohne eigene Spalten.

- Du wählst zwei bis vier Spalten mit je höchstens fünf Zeilen und schreibst freien Text mit Platzhaltern: `{firma}`, `{adresszusatz}`, `{strasse}`, `{plz}`, `{ort}`, `{email}`, `{telefon}`, `{bank}`, `{kontoinhaber}`, `{iban}`, `{bic}`, `{steuernummer}`, `{ustid}`, `{weee}`. Jede Spalte hat dafür **{ } Platzhalter** mit dem Wert aus den Firmendaten, oder du tippst `{` wie in den [Belegtexten](rechnungen-texte.md#platzhalter).
- Text lässt sich auszeichnen wie in den Belegtexten, nur ohne Listen: markieren und **F**, **K** oder **U** wählen, oder die Zeichen tippen (`*fett*`, `_kursiv_`, `__unterstrichen__`). Das gilt für deinen Text, auch um Platzhalter herum; Zeichen aus den Firmendaten bleiben wörtlich. Text in Backticks bleibt wörtlich wie in den [Belegtexten](rechnungen-texte.md#fett-kursiv-unterstrichen-und-listen).
- Fehlt der Wert zu einem Platzhalter, entfällt die ganze Zeile: Ohne Telefonnummer erscheint keine Zeile „Telefon“.
- `{weee}` setzt die WEEE-Reg.-Nr. aus den [Firmendaten](einrichtung.md#firmendaten) ein. Steht der Platzhalter nirgends, hängt Haben „WEEE-Reg.-Nr. …“ ans Ende der letzten Spalte, wenn die Firma eine Nummer hat, wie bei der Steuernummer. In der automatischen Fußzeile steht sie in der Spalte der Steuernummern.
- Eine leere Zeile bleibt als Abstand stehen, auch am Anfang einer Spalte, und zählt zu den fünf Zeilen. Leere Zeilen am Ende einer Spalte entfallen.
- Steuernummer oder USt-IdNr. muss auf der Rechnung stehen (§ 14 Abs. 4 Nr. 2 UStG). Haben speichert die Fußzeile nur, wenn `{steuernummer}` oder `{ustid}` vorkommt.
- Hat deine Firma die genannte Nummer nicht, setzt Haben die vorhandene ans Ende der letzten Spalte. Bei Reverse Charge und innergemeinschaftlicher Lieferung steht die USt-IdNr. immer auf der Rechnung (§ 14a UStG).
- Lange Wörter wie E-Mail-Adressen brechen um, in der Randspalte von Elegant und Atelier wird die Zeile kleiner gesetzt; der untere Rand wächst mit.
- Dein Text wird nicht übersetzt: Auf englischen Belegen steht er so, wie du ihn schreibst.

Mit **Werte bündig** beginnen die Werte einer Spalte an derselben Stelle. Trenne dafür Beschriftung und Wert mit einem senkrechten Strich; Leerzeichen davor und danach sind egal. Lange Werte brechen unter ihrem Anfang um.

```text
Tel.: | {telefon}
E-Mail: | {email}
IBAN | {iban}
```

- Je Zeile trennt der erste Strich; als Text schreibst du ihn `\|` oder in Backticks wie in den [Belegtexten](rechnungen-texte.md#fett-kursiv-unterstrichen-und-listen).
- In der Randspalte von Elegant und Atelier steht die Beschriftung über dem Wert, gesetzt wie die Angaben zum Beleg darüber. Reicht dort der Platz nicht, stehen Beschriftung und Wert in einer Zeile.
- Eigene Typst-Vorlagen bekommen die Zeilen in `footerRows` ([Feldvertrag](belegvorlagen.md#felder)).

**Spalten ausrichten** stellt die Spalten **oben** (ab Werk) oder **unten** bündig, auch die der automatischen Fußzeile und die Registerangaben als Spalte. In der Randspalte von Elegant und Atelier stehen die Spalten untereinander, dort wirkt die Einstellung nicht.

### Pflichtangaben einer GmbH oder UG

Die Angaben nach [§ 35a GmbHG](rechnungen.md#pflichtangaben-einer-gmbh-oder-ug) setzt Haben selbst in den Fuß, oder du setzt sie mit Platzhaltern in deine Spalten:

- `{rechtsform}`, `{sitz}`, `{registergericht}`, `{registernummer}`, `{geschaeftsfuehrung}` und `{aufsichtsratsvorsitz}`. Steht einer drin, müssen alle drinstehen, sonst lässt sich die Fußzeile nicht speichern; die Meldung nennt die fehlenden. `{rechtsform}` bleibt leer, wenn der Firmenname sie schon nennt, `{aufsichtsratsvorsitz}` ohne Vorsitzenden des Aufsichtsrats; ihre Zeilen entfallen.
- **Registerangaben** wählt, wo Haben sie selbst setzt: **Wie im Layout** (Klar in der Fassung „Klassisch“ als Zeile darunter, die übrigen als Spalte), **Als Spalte** oder **Als Zeile darunter**, auch in Klassisch; in der Randspalte von Elegant und Atelier stehen sie immer unter den übrigen Angaben. Die Einstellung steht nur da, wenn die Firma Registerangaben hat, also nicht beim Einzelunternehmen. Stehen die Platzhalter in deiner Fußzeile, gilt deren Stelle, und die Einstellung ist aus.
- Als Spalte zählen sie zu den höchstens vier Spalten, mit eigener Fußzeile bleiben also drei; als Zeile nicht.
- Wird die Rechtsform später zur GmbH, setzt Haben die Angaben selbst, solange nicht alle Platzhalter in der Fußzeile stehen.

## Layouts

Unter **Einstellungen › Beleggestaltung › Layouts** siehst du jedes Layout als Blatt, eingebaut oder eigen: eine erfundene Rechnung im Briefkopf deiner Gestaltung (bei eigenen Mahnungslayouts eine erfundene Mahnung), bevor du wählst. Ein Klick auf das Blatt macht es groß. **Verwenden** wählt das Layout für alle Belegarten, zu denen es passt; gespeichert wird erst mit **Übernehmen**, **Verwerfen** nimmt die Wahl zurück. Die Kachel mit **Aktuell** ist das Layout, das gilt.

Unter **Je Belegart abweichend wählen** bekommt eine Belegart ein anderes, etwa das Angebot. Ein eigenes Layout ist entweder für Belege oder für Mahnungen; wählst du es für alle, behält die übrige Art ihr Layout. Wie man ein Layout schreibt, was Haben beim Hochladen prüft und wie Pakete freigegeben werden, steht unter [Eigene Belegvorlagen](belegvorlagen.md).

| Layout | Optionen |
| --- | --- |
| Klar (ab Werk) | Fassung Standard oder Klassisch; in der Fassung Standard Kerndaten mit Linie oder auf einer Karte |
| Modern | Akzentfarbe farbig oder sparsam; Linie über dem Fuß (ab Werk ohne) |
| Strukturiert | Infoblock als Tabelle oder im Kasten |
| Elegant | Fuß in der Randspalte (ab Werk) oder unten; Kerndaten als Liste oder zweispaltig (nur mit Fuß unten) |
| Atelier | Fuß unten (ab Werk) oder in der Randspalte; Kerndaten als Liste oder zweispaltig (nur mit Fuß unten). |

- Die Optionen eines eingebauten Layouts stehen unter den Mustern, für das über **Verwenden** gewählte Layout (sonst für das erste zugeordnete mit Optionen). Das Muster zeigt eine Änderung sofort; gespeichert wird mit **Übernehmen**. Sie gelten für jede Belegart mit diesem Layout. Ein Wert, den eine andere Option ausschließt, ist ausgegraut.
- In der [Vorschau](rechnungen.md#vorschau) zeigt das Zahnrad das Layout der Belegart mit seinen Optionen; eine Änderung dort siehst du sofort und speicherst sie mit **Gestaltung speichern**.
- **Eingebautes Layout herunterladen** gibt dir ein Layout als Grundlage für ein [eigenes](belegvorlagen.md): eine Variante seiner Optionen für Belege oder Mahnungen als Typst-Datei ohne Importe, alle Varianten eines Layouts oder alle Layouts als ZIP. Die Variante steht fest in der Datei; die Auswahl dort ändert die Gestaltung nicht.

Verwendet ein eigenes Layout eine Einstellung der Gestaltung nicht, etwa den GiroCode oder die Falz- und Lochmarken, steht darunter ein Hinweis mit dem Namen des Layouts. Wirkt die Einstellung auf keinen Beleg mehr, ist sie aus; siehe [Einstellungen, die das Layout nicht verwendet](belegvorlagen.md#hochladen-und-zuordnen).
