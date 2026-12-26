---
title: "Entscheidung: Text im PDF mit tsvector suchen"
description: >-
  Entscheidung zu #2160: Die Textebene der PDFs sucht Wortanfänge über einen tsvector-Index statt über Trigramme;
  Vergleich mit 20.000 Belegen, Tabelle für ausgelesenen Text und Grenzen.
---

# Entscheidung: Text im PDF mit `tsvector` suchen

**Status:** umgesetzt mit den Pull Requests zu [#2160](https://github.com/Speicherstadt/haben/issues/2160): Belege in [#2241](https://github.com/Speicherstadt/haben/pull/2241), danach Umzugsarchiv und übernommene Rechnungen.
**Bezug:** [Die Suche bleibt in PostgreSQL](suche-postgres.md), [Suchen](../suche.md#was-sie-findet), [#2075](https://github.com/Speicherstadt/haben/issues/2075) (Positionen und Texte).
**Nachtrag (18.12.2026):** Seit [#3307](https://github.com/Speicherstadt/haben/issues/3307) liest der MuPDF-Prozess der Belegvorschau die Textebene, nicht mehr `pdftotext`; die Grenzen bleiben.

**Anlass:** Positionen und Freitexte durchsucht Haben mit Trigrammen und `ilike`, also auch mitten im Wort. Die Textebene eines PDFs ist viel länger, oft mehrere Kilobyte, und häufige Wörter wie „Rechnung“ oder „GmbH“ stehen in fast jedem Beleg.

**Entscheidung:**

- **Wortanfänge über `tsvector`.** Ein GIN-Index über `to_tsvector('simple', …)` des Texts ohne Akzent (`haben_unaccent`) und mit Leerzeichen statt Satzzeichen. Jedes eingegebene Wort muss als Wortanfang vorkommen, in beliebiger Reihenfolge (`'lindenhof':* & 'hausmeister':*`). `simple` ohne Stammformen lässt Namen und Nummern, wie sie stehen. Ohne die Satzzeichen zerlegt der Parser „RE-2026-0815“ in `re`, `2026` und `-0815` und „4711/2026“ oder eine E-Mail-Adresse in ein einziges Wort; so passten Nummern nicht zu den Wörtern der Eingabe. Die Ausdrücke stehen einmal in `server/db/volltext.ts` für Schema und Abfrage.
- **Keine Trigramme:** Bei einem Wort in vielen Belegen prüft PostgreSQL jeden Treffer am Text nach (`ilike`), bei 20.000 Belegen Hunderte Millisekunden.
- **Keine Phrase (`<->`):** Für die Reihenfolge braucht PostgreSQL die Lage der Wörter. Der Ausdrucksindex hat sie nicht, also zerlegt PostgreSQL jeden Kandidaten neu, bis zu Sekunden. Eine gespeicherte `tsvector`-Spalte hätte sie, stünde aber mit dem ganzen Text ein zweites Mal im Audit-Log.
- **Eigene Tabelle `file_texts`** statt einer Spalte an `documents`: Der Text ist abgeleitet und neu erzeugbar, gehört also in kein Siegel. Je Quelle eine Spalte mit Fremdschlüssel und `on delete cascade`, genau eine gesetzt: Mit einem gelöschten Beleg geht sein Text, gefunden wird nichts Verwaistes. Eine übernommene Rechnung hat keinen eigenen Eintrag: Ihr Original-PDF ist eine Datei des Archivbelegs, aus dem sie entstand. Die Herkunft (`source`) ist eine offene Liste; eine spätere wie die KI-Auslesung braucht keine Migration bestehender Einträge. Text aus der Textebene geht vor, ein Scan ohne Textebene bekommt einen Eintrag ohne Text, den eine andere Herkunft füllen darf.
- **Grenzen:** höchstens 50 Seiten und 1 MB Text je Datei. Ausgelesen wird nur lokal mit `pdftotext`, beim Hochladen und für den Bestand im Job `document_texts`, je Lauf höchstens 500 Belege oder zehn Minuten.

**Vergleich** mit 20.000 Belegen zu je rund 450 Wörtern (gut 3 KB), jedes dritte selten wie ein Name oder eine Nummer, die Datenbank auf 2 CPUs. p95 in ms für die Ids der neuesten sechs Treffer, je Eingabe 20 Läufe; die letzte Spalte mit dem Ausdruck ohne Satzzeichen, wie er jetzt im Index steht:

| Eingabe | Treffer | Trigramme (`ilike`) | `tsvector` als Phrase | `tsvector`, Wortanfänge |
| --- | ---: | ---: | ---: | ---: |
| „Hausmeisterdienst Lindenhof“ | 100 | 7 | 30 | 0,6 |
| „Objekt Nord“ | 400 | 21 | 100 | 1 |
| „Rechnung“ | 13.334 | 735 | 5 | 10 |
| „Bankverbindung IBAN“ (getrennt im Text) | 0 bzw. 6.667 | 430 | 5.282 | 6 |
| „xyzxyz“ | 0 | 0,3 | 0,2 | 0,3 |

Der `tsvector`-Index war mit 206 MB größer als der Trigramm-Index (55 MB), weil die seltenen Wörter je einen Eintrag bekommen; echte Belege wiederholen mehr Wörter.

**Messung der ganzen Schnellsuche** (`search-messung.test.ts`, Mengen aus #617 und dazu 20.000 PDF-Belege mit Text, Datenbank auf 2 CPUs, p95 in ms):

| Eingabe | allein | zwei Nutzer |
| --- | ---: | ---: |
| „Hausmeisterdienst Lindenhof“ (seltener Text nur im PDF) | 5 | 41 |
| „Rechnung“ (Wort in zwei von drei PDFs) | 24 | 40 |
| „Objekt Nord“ (Text in Positionen und PDF) | 21 | 69 |
| „Objekt Nord“, Steuerberatung | 16 | 66 |

Die übrigen Eingaben aus [Die Suche bleibt in PostgreSQL](suche-postgres.md) blieben unter 70 ms.

**Folgen:**

- Mitten im Wort findet der Text im PDF nichts: „meisterdienst“ findet „Hausmeisterdienst“ nur in Positionen und Notiz.
- Passen die Wörter eines Texts nicht in einen `tsvector` (höchstens 1 MB), bleibt der Eintrag ohne Text und als gekürzt markiert.
- Die Fundstelle zeigt ein Stück um die ganze Eingabe oder, wo sie so nicht steht, um ihr erstes Wort.
- Neu bewerten, wenn Teilwörter im PDF ausdrücklich gewünscht werden oder p95 mit den Mengen aus #617 über 100 ms steigt.

Die Messung wiederholen: siehe [Tests](../entwicklung.md#tests), `HABEN_SUCHMESSUNG`. Den Vergleich der drei Indizes gibt es nicht als Test; er ist mit diesem Pull Request einmal gelaufen.

## Ergänzung zu [#3384](https://github.com/Speicherstadt/haben/issues/3384)

Bei Fremdrechnungen gibt es keinen Archivbeleg. Deshalb verweist `file_texts.invoice_id` direkt auf die Rechnung. Haben liest das Original nach der Buchung aus. Der bestehende Job `document_texts` holt ältere Fremdrechnungen nach.

## Ergänzung zu [#1685](https://github.com/Speicherstadt/haben/issues/1685)

Den OCR-Text aus dem API-Upload speichert Haben mit der Herkunft `api-ocr`. Er lässt sich nicht aus der Datei neu erzeugen. Die Textebene ersetzt ihn nur, wenn eine Seite für sich brauchbaren Text hat: Eingangsstempel auf einem mehrseitigen Scan verdrängen ihn nicht.
