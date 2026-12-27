---
title: "Bewirtung belegen: Anlass, Teilnehmer und Trinkgeld"
description: >-
  Geschäftsessen in Haben festhalten: Anlass, Teilnehmer, Ort, Tag und Trinkgeld am Beleg eintragen, bestätigen und als Bewirtungsbeleg (PDF) laden.
---

# Bewirtung von Geschäftspartnern

Kosten eines Geschäftsessens zählen zu 70 % als Betriebsausgabe, und nur mit schriftlichen Angaben zu Ort, Tag, Teilnehmern, Anlass und Höhe ([§ 4 Abs. 5 Satz 1 Nr. 2 EStG](https://www.gesetze-im-internet.de/estg/__4.html)). In einer Gaststätte genügen Anlass und Teilnehmer, wenn die Rechnung dabei ist. Haben fragt alle Angaben am Beleg ab, auch am Handy gleich nach dem Fotografieren. Die Aufteilung in 70 % und 30 % macht die EÜR, die Vorsteuer zählt voll.

## Angaben eintragen

Hat eine Position die Kategorie **Bewirtung von Geschäftspartnern**, steht am Beleg der Abschnitt **Angaben zur Bewirtung**:

| Feld | Was hineingehört |
| --- | --- |
| Anlass | Woran man den geschäftlichen Vorgang oder die Geschäftsbeziehung erkennt, etwa „Abstimmung zum Relaunch der Website“ ([R 4.10 Abs. 9 EStR](https://lsth.bundesfinanzministerium.de/esth/2025/A-Einkommensteuergesetz/II-Einkommen-2-24b/3-Gewinn-4-7i/Paragraf-4/r-4-10-8-9.html)) |
| Teilnehmer | Je Zeile eine Person mit Namen, bei Gästen mit Firma. Dein Name steht schon da. Bei großen Gruppen, deren Namen festzuhalten unzumutbar ist, genügen Zahl und Sammelbezeichnung (R 4.10 Abs. 9 EStR), als eigene Zeile unter deinem Namen, etwa „30 Besucher der Muster GmbH“ |
| Ort, Tag der Bewirtung | Vorbelegt mit Lieferant und Leistungs- oder Belegdatum |
| Trinkgeld | Siehe [Trinkgeld](#trinkgeld) |

**Angaben bestätigen** hält dein Benutzerkonto und den Zeitpunkt fest. Änderst du danach Angaben oder Betrag, gilt die Bestätigung nicht mehr, und Haben bittet um eine neue. Die früheren Fassungen bleiben unter **Frühere Fassungen** lesbar und stehen im Änderungsprotokoll, mit den Namen der Teilnehmer auch dann, wenn du den Entwurf löschst.

Fehlt etwas oder ist es nicht bestätigt, warnt der Dialog **Beleg buchen?**. Buchen geht trotzdem.

> [!IMPORTANT]
> Haben prüft nur, ob die Angaben da sind, nicht ob das Finanzamt den Nachweis anerkennt. Trag sie zeitnah ein und heb die Rechnung der Gaststätte auf ([BMF-Schreiben vom 19.11.2025](https://lsth.bundesfinanzministerium.de/esth/2025/B-Anhaenge/Anhang-16/II/anhang-16-II.html), Rn. 1). Sie muss maschinell erstellt und elektronisch aufgezeichnet sein, eine handgeschriebene Quittung reicht im Inland nicht (Rn. 1 und 13). Über 250 € muss auch dein Name darauf stehen (Rn. 12).

## Trinkgeld

Das Feld **Trinkgeld** legt eine eigene Position mit der Kategorie Bewirtung zu 0 % an. Das Trinkgeld zählt damit zur Bewirtung, ohne Vorsteuer. Beispiel: Rechnung über 88,00 € brutto (Speisen 60,00 € netto zu 7 %, Getränke 20,00 € netto zu 19 %), dazu 7,00 € Trinkgeld, über das Geschäftskonto bezahlt:

| Konto SKR03 | Konto SKR04 | Soll | Haben |
| --- | --- | ---: | ---: |
| 4650 Bewirtung von Geschäftspartnern | 6640 Bewirtung von Geschäftspartnern | 87,00 | |
| 1571 Vorsteuer 7 % | 1401 Vorsteuer 7 % | 4,20 | |
| 1576 Vorsteuer 19 % | 1406 Vorsteuer 19 % | 3,80 | |
| 1600 Verbindlichkeiten | 3300 Verbindlichkeiten | | 95,00 |

Steht das Trinkgeld nicht auf der Rechnung, meldet Haben „Stimmt mit dem Beleg, dazu 7,00 € Trinkgeld“. Den Nachweis musst du dann selbst führen, etwa indem es der Empfänger auf der Rechnung quittiert (BMF-Schreiben, Rn. 8).

Bei § 13b, innergemeinschaftlichem Erwerb und einer [Abrechnung über einen Zeitraum](belege.md#abrechnung-über-einen-zeitraum) gibt es das Feld nicht.

## Nach dem Buchen ergänzen

Am gebuchten Beleg trägst du als Inhaber Angaben mit **Angaben ergänzen** nach und änderst sie mit **Angaben ändern**. Der Beleg zeigt dann „Bestätigt am … von …, nach dem Buchen“. Buchung, Betrag und Siegel des Belegs ändern sich nicht.

Belege, die vor dieser Funktion gebucht wurden, bleiben, wie sie sind; auch sie lassen sich ergänzen. An einem stornierten Beleg geht es nicht mehr. **Neu erfassen** übernimmt Anlass, Teilnehmer, Ort und Tag in den neuen Entwurf, dort bestätigst du sie neu.

## Bewirtungsbeleg als PDF

**Bewirtungsbeleg (PDF)** fügt Angaben, Höhe, Trinkgeld, Bestätigung und Rechnung in ein Dokument zusammen. Nicht in der Höhe: was du als „davon privat“ abgetrennt hast, und bei § 13b die Steuer, die du selbst schuldest. Die Zeilen für Ort, Datum und Unterschrift sind leer, falls du auf Papier unterschreibst. Kann Haben die Rechnung nicht als Bild einfügen (HEIC, XML, Fotos über 64 Megapixel, Seiten nach der zehnten), steht das im PDF; leg das Original dann dazu.

Das [Jahresarchiv](exporte.md#jahresexport) enthält die PDFs unter `belege/bewirtung/` und alle Fassungen in `belege/bewirtung.csv`. Das PDF entsteht bei jedem Abruf neu; das Original der Rechnung bleibt unverändert gespeichert.

## Mit Steuerberatung abstimmen

Diese Fragen beantworten Gesetz, BMF-Schreiben und EStR nicht eindeutig: mit Steuerberatung abstimmen.

- **Genügt das Bestätigen in Haben als elektronische Genehmigung?** Das BMF verlangt eine elektronische Unterschrift oder Genehmigung mit Zeitpunkt, und spätere Änderungen müssen dokumentiert sein (Rn. 19 und 22). Haben hält Benutzerkonto, Zeitpunkt und jede Fassung fest; ob das Benutzerkonto als Nachweis der Person reicht, ist nicht geklärt. Willst du dich nicht darauf verlassen, druck das PDF, unterschreib es zeitnah und bewahr das unterschriebene Blatt mit der Rechnung auf (Rn. 1).
- **Zählt jedes Trinkgeld zu 70 %?** Haben zählt es zur Bewirtung, ohne Vorsteuer. Nach [R 4.10 Abs. 5 EStR](https://lsth.bundesfinanzministerium.de/esth/2025/A-Einkommensteuergesetz/II-Einkommen-2-24b/3-Gewinn-4-7i/Paragraf-4/r-4-10-5.html) können Trinkgelder dazugehören, wenn sie „von untergeordneter Bedeutung“ sind. Wo die Grenze liegt, steht dort nicht.
- **Wie spät darf man Angaben ergänzen?** Verlangt sind zeitnahe Angaben (Rn. 1 und 22), eine Frist nennt das BMF nicht. Haben zeigt den Zeitpunkt, auch wenn er nach dem Buchen liegt.

## Grenzen

- Die Bewirtung eigener Arbeitnehmer, etwa ein Betriebsfest, gehört nicht in diese Kategorie. Eine eigene hat Haben dafür nicht: Konto mit Steuerberatung abstimmen.
- Ob die Kosten angemessen sind, prüft Haben nicht.
- Je Beleg gibt es eine [Bezahlung](belege-bezahlen.md#bezahlung). Die Rechnung mit Karte und das Trinkgeld bar lassen sich an einem Beleg nicht getrennt angeben.
- Die KI liest Teilnehmer und Anlass nicht aus, auch wenn sie auf der Rechnung stehen.
