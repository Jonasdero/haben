---
title: "Zeiteinträge erfassen"
description: >-
  Zeiteinträge je Kunde mit Stundensatz erfassen, von Hand oder aus einem Zeiterfassungsprogramm wie Kimai über
  die REST-API, als Grundlage für die Rechnung.
---

# Zeiteinträge

Unter **Zeiteinträge** erfasst du abrechenbare Zeit je Kunde: Arbeitstag, Dauer, Tätigkeit und Stundensatz. Wer nach Stunden abrechnet, hat die Zeiten dort, wo auch die Rechnung entsteht, und muss sie nicht aus einem anderen Programm abtippen. Eine Zeiterfassung wie Kimai oder Toggl schickt ihre Einträge über die [REST-API](api.md#leistungen-und-zeiterfassung) an Haben; offene Zeiten aus FastBill und MOCO holt der Umzug ([FastBill](fastbill.md#offene-zeiten), [MOCO](moco.md#offene-zeiten)), aus Papierkram die Zeiteinträge im Jahres-ZIP ([Papierkram](papierkram.md#zeiteintraege)).

Eine Buchung entsteht aus einem Eintrag nicht: Er ist die Grundlage, aus der die Rechnung wird ([Abrechnen](#abrechnen)). Gebucht wird wie immer erst, wenn du die Rechnung festschreibst.

## Einträge anlegen

**Neuer Eintrag** öffnet das Formular:

| Feld | Bedeutung |
| --- | --- |
| Kunde | Nur Kunden stehen zur Wahl, kein reiner Lieferant und kein archivierter Kontakt; der Eintrag gehört diesem Kunden. |
| Arbeitstag | Der Tag, an dem du gearbeitet hast. |
| Dauer | Als `1:30`, als Dezimalzahl `1,5` oder in Minuten `90 min`. Mindestens eine Minute, höchstens 24 Stunden; für mehr Zeit legst du mehrere Einträge an. |
| Abrechenbare Dauer | Optional. Leer gilt die erfasste Dauer. Eine andere Dauer, wenn du nur einen Teil berechnest, etwa 1:00 bei 1:30 erfasst. |
| Nicht abrechenbar | Erfasst, kommt aber nie in einen Rechnungsentwurf, etwa interne Zeit. Der Eintrag zählt in der Liste mit seiner Dauer, aber ohne Betrag. |
| Projekt | Optional, freier Text zum Gruppieren und Filtern. Haben hat keine Projektverwaltung: keine Budgets und keine eigenen Sätze je Projekt, siehe [Roadmap](roadmap.md#bewusst-nicht). |
| Stundensatz | Optional. Ohne Angabe nimmt Haben den Satz des Kunden, siehe unten. |
| Tätigkeit | Optional. Steht später im [Stundennachweis](#stundennachweis) zur Rechnung. |

Die Liste zeigt die neuesten Arbeitstage zuerst.

- **Filter:** Kunde, Zeitraum, Projekt, Tätigkeit und **Stand** (offen, abgerechnet, nicht abrechenbar). Die Kundenauswahl zeigt Kunden mit Einträgen. Die Adresse behält die gewählten Filter.
- **Summen:** Unter der Liste stehen Anzahl, Stunden und Summe der Einträge im Filter; ein Eintrag ohne Stundensatz zählt in der Summe nicht mit.
- **Ändern und löschen** geht, solange ein Eintrag auf keiner Rechnung steht. Jede Änderung steht im Änderungsprotokoll.
- **Vom Kontakt aus:** **Zeiteinträge** auf der Kontaktseite zeigt die Einträge des Kunden ([Kontakte](kontakte.md#rechnungen-und-belege-am-kontakt)).

## Stundensatz

Den Stundensatz eines Kunden pflegst du im **Kontakt** unter **Weitere Angaben › Stundensatz**. Er ist die Vorgabe für neue Einträge dieses Kunden.

Jeder Eintrag **behält den Satz vom Anlegen** als Kopie. Erhöhst du später den Satz am Kunden, bleiben bestehende Einträge bei ihrem Satz; nur neue bekommen den neuen. So ändert sich der Betrag von Zeit, die schon erfasst ist, nicht rückwirkend. Hat der Kunde beim Anlegen keinen Satz und gibst du keinen an, bleibt der Eintrag ohne Satz; in der Liste steht dann „fehlt“. Den Satz trägst du am Eintrag nach.

Der Betrag eines Eintrags ist die abrechenbare Dauer mal Stundensatz, auf ganze Cent gerundet: 90 Minuten zu 95,00 € sind 142,50 €, bei einer abrechenbaren Dauer von 1:00 sind es 95,00 €. Ein nicht abrechenbarer Eintrag hat keinen Betrag.

## Einträge aus einer Zeiterfassung

Zeiterfassungsprogramme liefern Einträge über die [REST-API](api.md#leistungen-und-zeiterfassung); schickt ein Programm denselben Eintrag noch einmal, aktualisiert Haben ihn, statt ihn zu verdoppeln. Beim Bearbeiten steht, woher ein Eintrag kommt, etwa „Übernommen aus kimai“. Ein Beispiel steht unter [Zeitbuchungen aus Kimai holen](api.md#zeitbuchungen-aus-kimai-holen). Der [Zugang der Steuerberatung](steuerberatung.md) sieht die Seite nicht: Zeiteinträge sind keine Buchführungsunterlage.

## Abrechnen

Bei eingeschaltetem **Rechnungen schreiben** unter [Einstellungen › Bereiche](einrichtung.md#bereiche-ausblenden) macht **Abrechnen** aus den offenen Einträgen eines Kunden einen Rechnungsentwurf:

1. Wähle **Abrechnen**, dann im Filter der Liste den Kunden (ohne Kunden: [mehrere auf einmal](#mehrere-kunden-auf-einmal)) und, wenn du willst, Zeitraum, Projekt oder Tätigkeit. Der Stand steht dabei fest auf „Offen“. Die Liste zeigt dann genau die Einträge, die zur Wahl stehen, jeder mit einem Kästchen.
2. Alle sind angehakt. Nimm heraus, was nicht in diesen Entwurf soll; das Kästchen über der Liste wählt alle ab oder an. Ändert sich der Filter, sind wieder alle angehakt.
3. Haben zeigt vorab, wie viele Einträge angehakt sind, wie viele Stunden und welche Summe netto herauskommt, und wie die Positionen aussehen.
4. **Rechnungsentwurf anlegen** öffnet den Entwurf. Prüfe ihn wie jeden Entwurf, ergänze ihn und schreibe ihn fest. Die nicht angehakten Einträge bleiben offen.

Was in den Entwurf kommt:

- Die angehakten Einträge des Kunden. Sie müssen **abrechenbar** und noch **offen** sein: Nicht abrechenbare Einträge und solche, die schon auf einer Rechnung stehen, bietet Haben nicht an. Wurde einer inzwischen anderweitig abgerechnet, legt Haben nichts an und bittet, die Liste neu zu laden.
- Der einzige aktive [Ansprechpartner](kontakte.md#ansprechpartner) des Kunden, bei mehreren keiner, und seine [Lieferanschrift](kontakte.md#lieferanschriften) aus der Vorgabe.
- Kopf- und Fußtext aus dem [Standard-Textbaustein für Rechnungen](rechnungen-texte.md#standard-je-belegart), wenn es einen gibt.
- **Eine Position je Stundensatz**, „Leistungen“ in Std., mit den Projekten und dem Verweis auf den [Stundennachweis](#stundennachweis) als Anlage; den Text kannst du ändern. In die E-Rechnung kommt der Stundennachweis nur mit **Anhänge in die E-Rechnung** ([Anhänge in der E-Rechnung](rechnungen.md#anhänge-in-der-e-rechnung)).
- **Leistungszeitraum** vom ersten bis zum letzten Arbeitstag der Einträge, Rechnungsdatum heute, Steuersatz und Zahlungsziel wie bei einem neuen Entwurf. Format (bei einer Leitweg-ID XRechnung), Sprache, Skonto und die [Umsatzsteuer](rechnungen-umsatzsteuer.md#umsatzsteuer-vom-kunden) übernimmt Haben vom Kunden, wie im Rechnungseditor; bei § 13b stehen die Positionen dann auf 0 %.
- Fehlt bei einem Eintrag der Stundensatz, legt Haben nichts an: Trage ihn am Eintrag oder im Kontakt ein.

In Haben zeigen der Entwurf und die festgeschriebene Rechnung unter **Enthaltene Leistungen**, aus welchen Einträgen sie entstanden ist.

### Mehrere Kunden auf einmal

Ohne Kunden im Filter zeigt **Abrechnen** je Kunde mit offenen, abrechenbaren Einträgen im Filter eine Zeile mit Anzahl, Stunden und Summe netto; fehlt bei einem Eintrag der Stundensatz, steht das darunter. Ein archivierter Kontakt oder einer, der kein Kunde mehr ist, steht mit seinen offenen Einträgen in der Liste, lässt sich aber nicht abrechnen. **Vormonat** setzt den Zeitraum auf den Vormonat.

Alle Kunden sind angehakt. **Entwürfe anlegen** macht je angehaktem Kunden einen Entwurf aus seinen Einträgen im Filter, genau wie das Abrechnen dieses einen Kunden. Danach steht jeder Kunde mit einem Link auf seinen Entwurf da. Geht es bei einem nicht, etwa weil ein Stundensatz fehlt oder die Einträge inzwischen abgerechnet sind, steht er mit dem Grund dabei; die übrigen Entwürfe sind trotzdem angelegt. Festschreiben und Versenden bleibt je Entwurf ein eigener Schritt.

### Stundennachweis

Beim Festschreiben hängt Haben den Stundennachweis als PDF an die Rechnung (`Stundennachweis-<Rechnungsnummer>.pdf`, auf Englisch `Timesheet-…`): je Eintrag Datum, Projekt, Tätigkeit und abrechenbare Dauer, darunter die Summe in Stunden und Minuten und als Menge wie in der Position; bei verschiedenen Stundensätzen auch Satz und Summe je Satz. Kopf mit Rechnungsnummer, Kunde und Leistungszeitraum, in der Sprache der Rechnung. Logo, Schrift, Farbe und Fußzeile kommen aus der [Beleggestaltung](beleggestaltung.md), Briefpapier und Layout der Rechnung nicht. Er steht danach unter **Anhänge**, gesperrt wie die Rechnung, und beim Versand wählst du wie bei jedem [Anhang](rechnungen.md#zusätzliche-anhänge), ob er mitgeht.

Vorher öffnet **Stundennachweis ansehen** unter **Enthaltene Leistungen** im Entwurf denselben Nachweis aus den Einträgen und dem gespeicherten Stand des Entwurfs in einem eigenen Tab. Statt der Nummer steht im Kopf „Entwurf vom …“ mit dem Rechnungsdatum, über jeder Seite **ENTWURF** wie beim [Entwurf als PDF](rechnungen.md#entwurf-als-pdf); gespeichert wird dabei nichts.

Festschreiben geht nicht, solange Stunden oder Satz einer Position nicht mehr zu den Einträgen passen, etwa nach einer Änderung im Entwurf, oder schon zehn Anhänge an der Rechnung hängen. Eine Rechnungskorrektur übernimmt den Nachweis mit den übrigen Anhängen.

### Nicht zweimal abrechnen

- Ein Eintrag auf einer Rechnung ist mit ihr verknüpft; in der Liste steht die Rechnungsnummer als Link. Er lässt sich nicht noch einmal abrechnen.
- Solange die Rechnung ein **Entwurf** ist, lässt sich der Eintrag nicht ändern oder löschen. **Lösche den Entwurf**, dann ist er wieder offen.
- Der Entwurf bleibt beim Kunden der Einträge: Einen anderen Kunden lehnt Haben beim Speichern ab, und festschreiben lässt er sich nur, wenn alle Einträge dem Kunden der Rechnung gehören. Für einen anderen Kunden den Entwurf löschen, an den Einträgen den Kunden ändern und neu abrechnen.
- Mit der **festgeschriebenen** Rechnung ist er gesperrt: Dauer, Satz, Kunde, Tag, Text und die Verknüpfung ändern sich nicht mehr, auch nicht über die API.
- Ein **Storno** der Rechnung macht die Einträge wieder offen und änderbar; sie lassen sich auf eine neue Rechnung abrechnen. Eine **Korrektur** gibt sie nicht frei.
- Schickt eine Zeiterfassung einen schon abgerechneten Eintrag erneut, ändert sich nichts.
