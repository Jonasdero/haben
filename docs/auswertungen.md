---
title: "Auswertungen: EÜR und offene Posten"
description: >-
  Einnahmen-Überschuss-Rechnung nach Zufluss und Abfluss, Gesamtumsatz nach § 19 UStG,
  Einnahmen und Ausgaben je Monat, offene Posten zum Stichtag, Umsatz und Zahlungsdauer je Kunde, feste Einnahmen
  und Fixkosten aus laufenden Verträgen.
---

# Auswertungen

Die Seite „Auswertungen“ zeigt die Einnahmen-Überschuss-Rechnung (EÜR) eines Jahres, Einnahmen und Ausgaben je Monat und die offenen Posten. Daneben stehen die [BWA](bwa.md), die [Kostenstellenauswertung](buchhaltung.md#kostenstellen), bei einer steuerbegünstigten GmbH oder UG Ertrag und Aufwand je [Sphäre](buchhaltung.md#sphären), bei mehreren [Betrieben](buchhaltung.md#mehrere-betriebe) eines Einzelunternehmens das Ergebnis je Betrieb und gesamt und, mit dem Schalter **Umsatzsteuer**, Umsatzsteuer, Vorsteuer und Zahllast je Betrieb und für das Jahr die Zahlungen ans Finanzamt je Betrieb, die [Kunden](#kunden), die [Liquiditätsvorschau](liquiditaet.md), die [Planung](bwa.md#planung), die [Verträge](#verträge) und die [Vorprüfung](umsatzsteuer.md#vorprüfung) eines Monats. Als Anlage EÜR an das Finanzamt geht die EÜR unter [Jahreserklärungen](jahreserklaerung.md); DATEV-Export und Jahresarchiv stehen unter [Exporte](exporte.md).

Eine GmbH oder UG bilanziert (§ 238 HGB, § 8 Abs. 1 KStG) und macht keine EÜR. Bei ihr zeigt die Seite Einnahmen und Ausgaben je Monat nach Zahlung, Überschuss bzw. Fehlbetrag (inkl. Abschreibungen) und die offenen Posten, aber keine EÜR-Tabelle; den Gewinn zeigt der [Jahresabschluss](gmbh-abschluss.md#jahresabschluss-gmbh-und-ug).

<img src="screenshot-auswertungen.png" alt="Seite Auswertungen mit Kennzahlen, Säulendiagramm der Einnahmen und Ausgaben je Monat und der EÜR-Tabelle" width="900">

## Überblick

Rechts im Kopf wählst du das Jahr. Über den Kennzahlen steht in einem Satz das Ergebnis, etwa „2026 hast du bisher … Gewinn gemacht“; darunter vier Kennzahlen:

| Kennzahl | Bedeutung |
| --- | --- |
| Einnahmen (netto) | Summe der Monatswerte, ohne Umsatzsteuer |
| Ausgaben (netto) | Summe der Monatswerte, ohne Vorsteuer (Belege ohne Vorsteuerabzug brutto) |
| Gewinn bzw. Verlust | Betriebseinnahmen minus Betriebsausgaben laut EÜR, mit vereinnahmter Umsatzsteuer, gezahlter Vorsteuer und gezahlter Umsatzsteuer; nicht die Netto-Werte der ersten beiden Kennzahlen voneinander abgezogen; darunter stehen die Bruttosummen, aus denen er sich ergibt |
| Offene Forderungen | Summe aller offenen Rechnungen zum gewählten Stand (heute oder 31.12.), mit Anzahl und Zahl der überfälligen |

## EÜR nach Zufluss und Abfluss

Haben rechnet die EÜR nach § 4 Abs. 3 EStG: Es zählt, wann Geld fließt, nicht wann eine Rechnung geschrieben oder ein Beleg gebucht wurde. Gerechnet wird wie bei DATEV aus den Buchungen im Journal; eine Rechnung bzw. ein Beleg auf Ziel zählt mit jeder Zahlung anteilig ([Abgleich im Journal](buchhaltung.md#abgleich-im-journal)).

### Was zählt

| Quelle | Datum | EÜR-Position |
| --- | --- | --- |
| Zahlungseingang, im Bankabgleich einer Rechnung zugeordnet | Buchungstag des Umsatzes | Einnahmen netto (steuerpflichtig oder steuerfrei) und vereinnahmte Umsatzsteuer; bei einer Rechnung mit [Verkauf aus dem Anlagevermögen](rechnungen-umsatzsteuer.md#verkauf-aus-dem-anlagevermögen) der Erlös als „Veräußerung oder Entnahme von Anlagevermögen“ |
| Zahlung, im Bankabgleich einem Beleg zugeordnet | Buchungstag des Umsatzes | Ausgabe in der Kategorie des Belegs und gezahlte Vorsteuer; ohne Vorsteuerabzug der Bruttobetrag als Ausgabe; nicht abziehbare Geschenke zählen nicht als Ausgabe ([Anlage EÜR](jahreserklaerung.md#anlage-eür)). Ein [aufgeteilter Beleg](belege.md#mehrere-kategorien-auf-einem-beleg) zählt anteilig je Zeile in deren Kategorie |
| Gebuchter Beleg, privat oder bar aus der [Kasse](kasse.md) bezahlt | Belegdatum; ein Storno fließt am Datum der Gegenbuchung zurück | wie oben |
| Bareinnahme auf eine Rechnung im [Kassenbuch](kasse.md) | Datum der Bareinnahme | wie ein Zahlungseingang |
| Bankumsatz „Umsatzsteuer-Voranmeldung (Zahlung oder Erstattung)“, Ausgang | Buchungstag; die Vorauszahlung für Dezember [um den Jahreswechsel](#umsatzsteuer-vorauszahlung-um-den-jahreswechsel) im Vorjahr | An das Finanzamt gezahlte Umsatzsteuer |
| Bankumsatz „Umsatzsteuer-Voranmeldung (Zahlung oder Erstattung)“, Eingang | Buchungstag | Vom Finanzamt erstattete Umsatzsteuer |
| Bankumsatz „Sondervorauszahlung bei Dauerfristverlängerung (Zahlung oder Erstattung)“ | Buchungstag | wie „Umsatzsteuer-Voranmeldung (Zahlung oder Erstattung)“ |
| Bankumsatz „Kontoführung und Bankgebühren“ | Buchungstag | Ausgabe „Kontoführung und Gebühren“ |
| Bankumsatz „Mahngebühren und Verzugszinsen“ oder „Zinserträge“ | Buchungstag | Betriebseinnahmen; zur steuerlichen Zuordnung siehe [Bruttomethode](#bruttomethode) |
| Bankumsatz „Mahngebühren an Lieferanten (gezahlt)“ | Buchungstag | Ausgabe „Sonstiger Aufwand“, ohne Vorsteuer; eine Erstattung mindert sie |
| Bankumsatz „Verzugszinsen an Lieferanten (gezahlt)“ | Buchungstag | „Übrige Schuldzinsen“, ohne Vorsteuer; eine Erstattung mindert sie |
| Bankumsatz „Steuerzahlung oder Erstattung“ | Buchungstag | je nach Steuerart und Teil ([Steuerzahlungen](bank-steuern-darlehen.md#steuerzahlungen)); Gewerbesteuer nur nachrichtlich, private Steuern gar nicht |
| Bankumsatz „Einnahme oder Ausgabe (Kategorie, Steuersatz)“ | Buchungstag | Einnahme netto und vereinnahmte Umsatzsteuer; Ausgabe brutto in der Kategorie ([Auf eine Kategorie buchen](bank.md#auf-eine-kategorie-buchen)) |
| Bankumsatz „Aufladung Guthaben“ | Buchungstag | Ausgabe brutto in der Kategorie, ohne Vorsteuer ([Aufladung eines Guthabens](bank.md#aufladung-eines-guthabens)) |
| Beleg, mit einer Aufladung verrechnet | Tag der Aufrechnung | Ausgabe und Vorsteuer wie bei einer Zahlung des Belegs; die Kategorie der Aufladung sinkt um den verrechneten Betrag ([Mit einer Aufladung verrechnen](belege-bezahlen.md#mit-einer-aufladung-verrechnen)) |
| Bankumsatz „Darlehen“ | Buchungstag | Zinsen und Gebühren als „Schuldzinsen zur Finanzierung von Anlagevermögen“ bzw. „Übrige Schuldzinsen“; Auszahlung und Tilgung zählen nicht ([Darlehen](bank-steuern-darlehen.md#darlehen)) |
| Bankumsatz „Überzahlung eines Kunden“ oder „Rückzahlung einer Überzahlung“ | Buchungstag | zählt nicht ([Überzahlung eines Kunden](bank.md#überzahlung-eines-kunden)) |
| Bankumsatz „Lohn/Gehalt an Mitarbeiter“, „Lohnsteuer-Anmeldung (Zahlung oder Erstattung)“ oder „SV-Beiträge an Krankenkasse oder Minijob-Zentrale“ | Buchungstag | Löhne und Gehälter einschließlich Lohnsteuer und Sozialversicherung; eine Rückzahlung mindert sie ([Lohn](lohn.md#buchung)) |
| Kursdifferenz beim Ausgleich einer Rechnung oder eines Belegs in Fremdwährung | Buchungstag | Erträge bzw. Aufwendungen aus Kursdifferenzen; die Rechnung bzw. der Beleg zählt dafür in voller Höhe ([Bankabgleich](bank.md#kursdifferenz-bei-fremdwährung)). In der Anlage EÜR: nicht steuerbare Einnahmen bzw. übrige Ausgaben |
| Beleg mit Kategorie „Anlagegut“, bezahlt | Buchungstag bzw. Belegdatum | nur die Vorsteuer; der Kaufpreis wirkt über die AfA |
| [Manuelle oder freie Buchung](buchhaltung.md#manuelle-und-freie-buchungen), im Einzelunternehmen | Datum der Buchung | nach ihren Konten: Erlös als Einnahme, Aufwand in der Zeile seines Kontos, Umsatzsteuer als vereinnahmte Umsatzsteuer; Privatkonten zählen nicht |
| Journalbuchung aus dem [Datenimport](belegimport.md#zahlungen-journal-und-eür) | bei offenen Forderungen/Verbindlichkeiten erst am Tag der zugeordneten Zahlung, sonst Buchungsdatum | nach den ursprünglichen Konten, auch bei [Steuerkonten](#steuerkonten-im-übernommenen-journal), Teilzahlungen anteilig; eine Rechnung aus einem [Saldenvortrag](#saldenvortrag-im-übernommenen-journal) nicht immer |
| [Sachentnahme](buchhaltung.md#manuelle-und-freie-buchungen) (freie Buchung mit Steuerschlüssel) | Datum der Buchung | Sonstige Sach-, Nutzungs- und Leistungsentnahmen (netto) und die Umsatzsteuer darauf bei der vereinnahmten Umsatzsteuer |
| [Pauschale](pauschalen.md) | Datum der Pauschale, beim Arbeitszimmer das Jahr | Ausgabe je Pauschale (Homeoffice, Arbeitszimmer, Fahrten, Verpflegung, Wege zur Betriebsstätte) |
| Anlagenverzeichnis | Jahr laut Abschreibungsplan | AfA, Sofortabschreibung GWG, Auflösung Sammelposten, Restbuchwert bei Abgang ([Anlagen und AfA](anlagen.md)) |
| Entnahme einer Anlage | Abgangsdatum | Entnahmewert als „Veräußerung oder Entnahme von Anlagevermögen“, die Umsatzsteuer darauf als „Umsatzsteuer auf unentgeltliche Wertabgaben“ ([Entnahme](anlagen.md#entnahme)) |

Bei Teilzahlungen teilt Haben die Zahlung im Verhältnis der Rechnung bzw. des Belegs auf Netto und Steuer je Steuersatz auf, nach der [Verrechnung einer Korrektur](rechnungen-korrigieren.md#verrechnen-ohne-zahlung) im Verhältnis dessen, was von der Rechnung bleibt. Eine aufgehobene Zuordnung hebt die Zahlung in derselben EÜR-Position auf, auch eine Umsatzsteuerzahlung; sie zählt nicht als Erstattung des Finanzamts ([amtliche Anleitung EÜR 2025, Zeilen 18 und 58](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2025)).

Raten rechnet Haben über alle Zahlungen fort, auch über den Jahreswechsel: Ist alles bezahlt, ergeben sie auf den Cent die gebuchten Beträge.

**Konten ohne eigene Zeile.** Eine Kanzlei bucht auch auf Erfolgskonten, die Haben selbst nicht bebucht, etwa SKR03 4127 „Geschäftsführergehälter“. Übernimmt der [Datenimport](belegimport.md#zahlungen-journal-und-eür) solche Buchungen bei GmbH und UG, zählen die Auswertungen sie nach dem GuV-Posten des Kontos im DATEV-Kontenrahmen bei den Einnahmen bzw. Ausgaben; eine Erstattung auf ein Aufwandskonto mindert die Ausgaben. Im Einzelunternehmen und in der GbR lehnt der Import sie ab; was vorher übernommen wurde, nennt der [Abgleich](buchhaltung.md#abgleich-im-journal).

Nicht als Einnahme oder Ausgabe zählen bei GmbH und UG:

- die Steuern vom Einkommen und Ertrag: Körperschaft-, Gewerbe- und Kapitalertragsteuer und der Solidaritätszuschlag wie bei Buchungen von Haben, dazu latente Steuern ([§ 274 Abs. 2 Satz 3 HGB](https://www.gesetze-im-internet.de/hgb/__274.html)) und ausländische Steuern;
- die Verwendung des Ergebnisses, etwa eine Einstellung in Rücklagen ([§ 275 Abs. 4 HGB](https://www.gesetze-im-internet.de/hgb/__275.html)) oder eine Vorabausschüttung (DATEV-Kontenrahmen 2026, [SKR03](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11174%20SKR03%20BilrUg.pdf#page=18) 2870, [SKR04](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11175%20SKR04%20BilrUg.pdf#page=29) 7790).

### Umsatzsteuer-Vorauszahlung um den Jahreswechsel

Regelmäßig wiederkehrende Ausgaben, die kurze Zeit nach dem Ende des Jahres abfließen, zu dem sie wirtschaftlich gehören, zählen in diesem Jahr ([§ 11 Abs. 2 Satz 2 EStG](https://www.gesetze-im-internet.de/estg/__11.html)). „Kurze Zeit“ sind höchstens zehn Tage (H 11 EStH), also der 22. Dezember bis 10. Januar. Gezahlt allein reicht nicht, fällig sein muss die Vorauszahlung in den zehn Tagen (BFH, Urteil vom 16.02.2022, X R 2/21, BStBl II 2022, 448). Eine Zahlung „Umsatzsteuer-Voranmeldung (Zahlung oder Erstattung)“, die im [Bankabgleich einer Voranmeldung zugeordnet](bank.md#voranmeldung-zahllast-und-erstattung) ist und zwischen 1. und 10. Januar gebucht, zählt Haben deshalb so:

| Vorauszahlung für | ohne Dauerfristverlängerung | mit [Dauerfristverlängerung](umsatzsteuer.md#dauerfristverlängerung) |
| --- | --- | --- |
| Dezember bzw. 4. Quartal | fällig 10. Januar ([§ 18 Abs. 1 Satz 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__18.html)): **Vorjahr** | fällig 10. Februar ([§ 46 UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__46.html)): Jahr der Zahlung (BFH, Urteil vom 21.06.2022, [VIII R 25/20](https://www.bundesfinanzhof.de/de/entscheidung/entscheidungen-online/detail/STRE202210196/)) |
| November | verspätet gezahlt: Jahr der Zahlung | fällig 10. Januar: **Vorjahr** |

Fällt der 10. Januar auf ein Wochenende oder einen Feiertag, rechnet Haben trotzdem mit dem 10.: Die Verschiebung nach § 108 Abs. 3 AO zählt für § 11 EStG nicht (BFH, Urteil vom 27.06.2018, X R 44/16). Zum Jahreswechsel 2026/27 ist der 10. Januar ein Sonntag; die Zahlung am 11. Januar ist pünktlich, zählt in der EÜR aber im Jahr der Zahlung. Ob die Finanzverwaltung das weiter so anwendet, klärst du mit deiner Steuerberatung.

Eine Erstattung aus der Voranmeldung für Dezember, Zahlungen ohne Bezug auf eine Voranmeldung und die Sondervorauszahlung zählen am Buchungstag. Ob eine Erstattung regelmäßig wiederkehrend ist, klärst du mit der Steuerberatung. Die Buchung selbst behält ihr Datum; nur die EÜR zählt die Zahlung im Vorjahr.

**Abgegebenes Vorjahr:** War die Anlage EÜR oder die Einkommensteuererklärung des Vorjahres schon übermittelt oder vermerkt oder das Jahr abgeschlossen, als du die Zahlung zugeordnet hast, ändert Haben das Vorjahr nicht (GoBD). Die Zahlung zählt dann im Jahr der Zahlung, und die Vorprüfung der [Anlage EÜR](jahreserklaerung.md#anlage-eür) nennt sie mit Zeitraum und Betrag, damit du mit der Steuerberatung klärst, ob die Erklärung des Vorjahres zu berichtigen ist. Was eine Übermittlung ins Vorjahr verschoben hat, bleibt dort, auch wenn du später die Dauerfristverlängerung änderst.

**Aufrechnung beim Finanzamt.** Verrechnet das Finanzamt etwa eine Erstattung für das Vorjahr mit einer Vorauszahlung, zählt der Betrag wie bei zwei Bankzahlungen als erstattete und als gezahlte Umsatzsteuer. Der Gewinn bleibt gleich ([Anleitung zur Anlage EÜR 2025, Zeilen 18 und 58](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2025)). Im übernommenen Journal erkennt Haben das an Buchungen zwischen Vorauszahlungen und Vorjahren (SKR03 1780 mit 1790, 1791, 1546 oder 1539, SKR04 3820 mit 3841, 3845, 1422 oder 1425).

### Was nicht zählt

- Bankumsätze, die du noch nicht zugeordnet hast. Ordne vor dem Jahresabschluss alles im [Bankabgleich](bank.md) zu.
- Belege, die noch nicht gebucht sind, und über die Bank zu zahlende Belege ohne zugeordnete Zahlung (die stehen unter „Offene Verbindlichkeiten“).
- Privatentnahmen und -einlagen sowie Geldtransit zwischen eigenen Konten. Sie sind nicht betrieblich. Ausnahmen sind die Sachentnahme und die private Nutzung von Firmenwagen: Sie zählen als Einnahme (§ 6 Abs. 1 Nr. 4 EStG).
- Rechnungsentwürfe und Rechnungen ohne Zahlungseingang.
- [Umbuchungen der Steuerkonten im Abschluss](umsatzsteuer.md#umbuchung-der-steuerkonten-im-abschluss) über 1789 bzw. 3840, der Saldenvortrag und die Anrechnung der Sondervorauszahlung. Sie gleichen nur Bestände aus.

### Bruttomethode

Wie in der Anlage EÜR ist die vereinnahmte Umsatzsteuer eine Betriebseinnahme. Gezahlte Vorsteuer und die an das Finanzamt gezahlte Umsatzsteuer sind Betriebsausgaben, eine Erstattung vom Finanzamt ist wieder Einnahme. Ob du Ist- oder Soll-Versteuerung eingestellt hast, ändert nicht, wann die EÜR eine Zahlung zählt; das betrifft nur die [Umsatzsteuer-Voranmeldung](umsatzsteuer.md) und nach einer [Korrektur](#korrektur-und-skonto-zu-einer-rechnung) die Aufteilung der Einnahmen. Nicht abziehbare Steuer gehört zum Aufwand oder zu den Anschaffungskosten; nur der [abziehbare Anteil](belege.md#anteiliger-vorsteuerabzug) steht unter den Vorsteuerbeträgen.

Die Tabelle „Einnahmen-Überschuss-Rechnung“ zeigt Betriebseinnahmen, Betriebsausgaben (je Belegkategorie und Pauschale eine Zeile, bei der Bewirtung nur der abziehbare Teil von 70 %, ohne nicht abziehbare Geschenke) und Gewinn bzw. Verlust, jeweils nur Zeilen mit Betrag. Darunter stehen nachrichtlich die nicht abziehbaren 30 % der Bewirtung, die nicht abziehbaren Geschenke über 50 € (mit Umsatzsteuer) und die nicht abziehbare Gewerbesteuer samt Nebenleistungen; Gewinn und Summen ändern sich dadurch nicht. Belege ohne gültige Kategorie landen unter „Sonstiger Aufwand“; welche Kategorie auf welches Konto geht, steht in [Buchhaltung in Haben](buchhaltung.md#kontenrahmen).

Wohin Einnahmen ohne gesonderte Umsatzsteuer gehören ([Amtliche Anleitung EÜR 2024](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2024), [Amtliche Anleitung EÜR 2025](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2025)):

| Fall | Zeile der Anlage EÜR |
| --- | --- |
| Kleinunternehmer im Zahlungsmonat, auch mit Befreiung nach § 4 UStG, Reverse Charge oder Leistungsort im Ausland | 12 |
| davon nicht steuerbare Betriebseinnahmen, ab 2025 dazu die Abzüge nach § 19 Abs. 2 UStG; erhöht den Gewinn kein zweites Mal | 13 (nachrichtlich) |
| Regelbesteuerung: umsatzsteuerfrei, nicht steuerbar, Reverse Charge | 16 |
| Leistung aus einem Jahr vor dem Wechsel zur Kleinunternehmerregelung, auch wenn du sie danach als Kleinunternehmer bezahlt bekommst | 15 und 17, ohne Umsatzsteuer 16 |
| Verkauf oder Entnahme einer Anlage | 19 |

### Korrektur und Skonto zu einer Rechnung

Hat eine Rechnung eine Korrektur, teilt die EÜR ihre Einnahmen so auf Netto und Umsatzsteuer auf wie die Voranmeldung, auch mit Skonto oder Forderungsausfall:

- **Ist**, bei Soll auch [Anzahlungen vor Leistung](rechnungen.md#abschlags--und-schlussrechnung): Die Voranmeldung meldet die Zahlungen, die EÜR teilt jede genauso auf.
- **Soll:** Die Voranmeldung meldet Rechnung, Korrektur und [Ausbuchung](rechnungen-korrigieren.md#ausbuchen). Eine Zahlung vor der [Verrechnung](rechnungen-korrigieren.md#verrechnen-ohne-zahlung) ist dagegen noch nach der ganzen Rechnung aufgeteilt, auch auf die zurückgenommene Position. Den Unterschied berichtigt Haben an dem Tag, an dem die Rechnung erledigt ist, etwa durch die Verrechnung. Liegt er in einem späteren Jahr als die Zahlung, bleibt das Jahr der Zahlung, wie es war.

Beispiel bei Soll: Rechnung über 1.000,00 € zu 19 % und 100,00 € zu 7 % netto. Eine Korrektur nimmt die 100,00 € zurück, der Kunde zahlt 1.190,00 €, danach verrechnest du Rechnung und Korrektur.

| | Netto | Umsatzsteuer |
| --- | --- | --- |
| Zahlung von 1.190,00 € | 1.009,25 € | 180,75 € |
| Berichtigung am Tag der Verrechnung | −9,25 € | 9,25 € |
| Einnahmen wie in der Voranmeldung | 1.000,00 € | 190,00 € |

Die Summe der Einnahmen und der Gewinn der ganzen Firma ändern sich dadurch nicht, die Aufteilung auf [Kostenstellen](buchhaltung.md#kostenstellen) und Betriebe schon.

### Steuerkonten im übernommenen Journal

Eine Kundenzahlung auf „Umsatzsteuer“ (SKR03 1770, SKR04 3800) zählt zur vereinnahmten Umsatzsteuer, auch bei im Inland steuerpflichtigen EU-Lieferungen. Rückzahlungen an Kunden mindern jeweils den ursprünglichen Einnahmeposten.

Bucht eine Kanzlei die Steuer von „nicht fällig“ (SKR03 1760, SKR04 3810) auf „Umsatzsteuer 19 %“ (SKR03 1776, SKR04 3806) um, ändert das die EÜR nicht, auch nicht im Folgejahr: Die Steuer zählt mit der Zahlung des Kunden ([Anleitung zur Anlage EÜR 2026, Zeile 17](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2026-09-01-anlage-EUER-2026.pdf?__blob=publicationFile&v=3)). Ausnahme: Zählt die Zahlung auf einen [Saldenvortrag](#saldenvortrag-im-übernommenen-journal) nicht, zählt seine Steuer erst mit der Umbuchung.

Bei den folgenden Konten lässt sich der Zahlungspartner aus der Kontonummer allein nicht erkennen. Haben zeigt die Annahme an der betroffenen EÜR-Zeile, im [Abgleich](buchhaltung.md#abgleich-im-journal) und in der [Vorprüfung](jahreserklaerung.md#anlage-eür). Prüfe Anlass und Zahlungspartner am Beleg mit deiner Steuerberatung.

| Fall | [SKR03](https://download.datev-shop.de/Gi9BwAwOqa5BR27mLwzWxA4Hzmw7JzTZ/12057#page=5) | [SKR04](https://download.datev-shop.de/MNCYtcVlKlAY2gMZzpefsLr0e9XFskQb/12058#page=4) | Annahme in der [Anlage EÜR 2026](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2026-09-01-anlage-EUER-2026.pdf?__blob=publicationFile&v=3) |
| --- | --- | --- | --- |
| Nachsteuer | 1782 | 3832 | Korrektur eines Kundenumsatzes, vereinnahmte Umsatzsteuer in Zeile 17 |
| Im anderen EU-Land geschuldete Umsatzsteuer | 1728, 1767, 1768 | 3798, 3817, 3818 | Teil der im Inland nicht steuerbaren Kundenzahlung in Zeile 16, bei Kleinunternehmern in Zeile 12 und nachrichtlich in Zeile 13 |
| Vorsteuerberichtigung nach [§ 15a UStG](https://www.gesetze-im-internet.de/ustg_1980/__15a.html) | 1528–1529, 1556–1559 | 1376–1377, 1396–1399 | Eingang als Erstattung vom Finanzamt in Zeile 18, Ausgang als Zahlung ans Finanzamt in Zeile 59 ([§ 9b Abs. 2 EStG](https://www.gesetze-im-internet.de/estg/__9b.html)) |

Die Konten für die Abführung an andere Länder (1729 und 1754 bzw. 3799 und 3854) fallen nicht unter diese Zuordnung. Eine [Berichtigung in der Voranmeldung](umsatzsteuer.md#berichtigung-nach--15a-kz-64) trägst du weiterhin von Hand ein.

### Saldenvortrag im übernommenen Journal

Steht eine offene Rechnung aus dem Vorjahr im übernommenen Journal als Saldenvortrag (Konten 9000 bis 9009), fehlt dort der Erlös bzw. Aufwand. Bei EÜR übernimmst du besser [ihre ursprüngliche Buchung](belegimport.md#zahlungen-journal-und-eür). Nennt die Zahlung den Vortrag in `settles`, zählt Haben sie im Jahr des Zuflusses ([§ 11 Abs. 1 Satz 1 EStG](https://www.gesetze-im-internet.de/estg/__11.html)), soweit seine Buchung die Rechnung erkennen lässt:

| Vortrag | Zahlung in der EÜR |
| --- | --- |
| Forderung netto an 9000 und in derselben Buchung die Umsatzsteuer, 19 % oder 7 % des Nettobetrags; durchlaufende Posten (SKR03 1590, SKR04 1370) daneben stören nicht | netto in Zeile 15, Umsatzsteuer in Zeile 17 |
| Jede andere Forderung, etwa brutto oder ohne Umsatzsteuer (auch bei Kleinunternehmern), mit der Steuer in einer eigenen Buchung, mit mehreren oder anderen Steuersätzen oder steuerfreiem Teil | zählt nicht, mit Hinweis; vorgetragene Umsatzsteuer zählt erst mit ihrer [Umbuchung](#steuerkonten-im-übernommenen-journal) |
| Verbindlichkeit | zählt nicht, mit Hinweis |

Der Hinweis steht an der EÜR, im [Abgleich](buchhaltung.md#abgleich-im-journal) und in der [Vorprüfung](jahreserklaerung.md#anlage-eür); der Abgleich zeigt dazu den Betrag als Abweichung, soweit der Erlös nicht nachgebucht ist. Bei [Bilanz](einrichtung.md#gewinnermittlung-eür-oder-bilanz) fehlt eine solche Zahlung ohne Hinweis in den Einnahmen und Ausgaben dieser Seite; der Jahresabschluss rechnet nicht damit.

- **Erlös schon nachgebucht:** Bucht das Journal nach dem Vortrag Erlöse gegen 9000 bis 9009, verrechnet Haben sie samt ihrer Umsatzsteuer mit den Zahlungen desselben Jahres auf vorgetragene Rechnungen. So zählt jede Rechnung einmal, auch brutto vorgetragen; dort bleibt der Hinweis stehen, auch wenn der Abgleich danach stimmt. Sind im selben Jahr auch Rechnungen bezahlt, deren Vortrag die Umsatzsteuer nennt, buchst du deren Erlös ebenfalls nach: Sonst rechnet Haben ihnen die Nachbuchung an, und der Abgleich zeigt eine Abweichung.
- **Nachgebucht, aber in diesem Jahr nicht bezahlt oder schon am Tag des Vortrags gebucht:** Der Erlös zählt trotzdem. Nennt der Vortrag die Umsatzsteuer (erste Zeile der Tabelle), zählt die Rechnung mit ihrer Zahlung noch einmal. Der Abgleich zeigt eine Abweichung und den Hinweis. Nimm den Erlös samt mitgebuchter Umsatzsteuer mit einer Gegenbuchung am selben Tag im Datenimport zurück und buche ihn am Tag der Zahlung neu.
- **Erfolgssummen aus einem Wechsel mitten im Jahr:** Kläre mit deiner Steuerberatung, ob sie die Zahlungen auf vorgetragene Rechnungen schon enthalten. Nach dem Tag des Vortrags gebucht, ersetzen sie diese Zahlungen. Bis zu diesem Tag gebucht, zählt beides. Ein Hinweis erinnert daran; er fehlt, wenn später gebuchte Summen kleiner sind als diese Zahlungen. Summen vom Tag selbst können auch nachgebuchte Rechnungen sein: Stimmt sonst alles, zeigt der Abgleich sie bis zur Höhe der vorgetragenen Rechnungen als Abweichung, auch wenn der Gewinn richtig ist.
- **Verkauf einer Anlage:** Er gehört in Zeile 19. Am Vortrag ist das nicht zu erkennen, Haben zählt ihn in Zeile 15.

## Gesamtumsatz nach § 19 UStG

Ab 2025 zeigt eine eigene Karte die Zählgrundlage nach [§ 19 Abs. 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html): vereinnahmte Nettoentgelte mit dem tatsächlichen Zahlungstag, unabhängig von Ist- oder Soll-Versteuerung. Teilzahlungen und Anzahlungen zählen beim Eingang, auch vor der Rechnung; die spätere Rechnung zählt nicht noch einmal.

Steuerbefreiungen nach § 4 Nr. 8 Buchst. i, Nr. 9 Buchst. b und Nr. 11 bis 29 UStG werden abgezogen, Nr. 8 Buchst. a bis h, Nr. 9 Buchst. a und Nr. 10 nur als Hilfsumsätze. Umsätze mit Anlagevermögen (§ 19 Abs. 2 Satz 2 UStG) und bestätigte nicht im Inland steuerbare Leistungen bleiben außer Ansatz. Die Auswahl der Befreiung beweist nicht ihre gesetzlichen Voraussetzungen.

Unter **Berechnungsgrundlage** siehst du Quellen, Zahlungstag, Nettoentgelt und den Grund der Einordnung. Gibt es Ungeklärtes, steht sie offen und zeigt nur die ungeklärten Zuordnungen. Unter **Einordnung** wählst du die übrigen. Was Haben nicht sicher einordnen kann, etwa alte freie Befreiungstexte, Zinserträge oder Buchungen ohne belegte Zahlung, rät es nicht: Solange solche Fälle offen sind, heißt die Summe **Bekannter Teilbetrag**, ohne die ungeklärten Werte. Eine [manuelle Buchung](buchhaltung.md#manuelle-und-freie-buchungen) von der Kasse auf inländische Erlöskonten zählt am Buchungstag, wenn jede Erlöszeile den Steuerschlüssel **KU** trägt. Die Grundlage ist weder der EÜR-Gewinn noch die Summe ausgestellter Rechnungen; fehlende Geschäftsvorgänge musst du weiterhin erfassen.

## Einnahmen und Ausgaben je Monat

Das Säulendiagramm zeigt je Monat die Einnahmen und Ausgaben netto nach Zahlungsdatum, also ohne Umsatzsteuer, Vorsteuer, Umsatzsteuerzahlungen und nicht abziehbare Steuern. Bankgebühren zählen zu den Ausgaben, der Erlös aus dem Verkauf einer Anlage zu den Einnahmen; AfA, Restbuchwerte, Privatnutzung und Entnahmen zählen nicht. Unter **Als Tabelle** stehen dieselben Zahlen mit Überschuss je Monat und Jahressumme.

## Offene Posten

Die drei Tabellen am Ende zeigen den Stand von heute oder, für ein vergangenes Jahr über den Schalter neben dem Jahr im Kopf, den zum 31.12. Sortiert wird nach Fälligkeit.

- **Offene Forderungen:** festgeschriebene Rechnungen und Rechnungskorrekturen, die nicht storniert sind, mit Betrag abzüglich zugeordneter Zahlungen. Eine Korrektur erscheint mit negativem offenem Betrag, ebenso eine Stornorechnung, solange die Zahlung auf die stornierte Rechnung noch nicht erstattet ist.
- **Offene Verbindlichkeiten:** gebuchte Belege mit Zahlung „Bank“, abzüglich zugeordneter Zahlungen. Ohne Fälligkeitsdatum gilt das Belegdatum.
- **Umsatzsteuer gegenüber dem Finanzamt:** Zahllast (positiv) und Erstattung (negativ) jeder abgegebenen Voranmeldung (bei [außerhalb von Haben bezahlten Anmeldungen](umsatzsteuer.md#schon-außerhalb-von-haben-bezahlt) ab der ersten zugeordneten Zahlung mit Bezug), abzüglich der zugeordneten Zahlungen; eine berichtigte Anmeldung als eigene Zeile über die Differenz ([Zahlung an das Finanzamt](umsatzsteuer.md#zahlung-an-das-finanzamt)).

Posten aus früheren Jahren stehen als Zeile über der Liste, die Spalte **Jahr** kennzeichnet sie. Eine Erstattung des Finanzamts ist nie überfällig; sie steht als „Erstattung erwartet“.

Auf den letzten Tag des Jahres (etwa **31.12.2026**, bei Beginn des Wirtschaftsjahres im Oktober **30.09.2026**) rechnen alle drei Tabellen zum Jahresende:

- **Zahlungen:** Offen ist, was bis einschließlich dieses Tages nicht gezahlt war.
- **Belege und Rechnungen:** Eine Rechnung gilt ab ihrem Rechnungsdatum, ein Beleg ab seinem Belegdatum, ohne Datum ab dem Tag des Hochladens.
- **Voranmeldungen:** Sie zählen mit dem Ende ihres Zeitraums, nicht mit dem Tag der Abgabe. Die Anmeldung für Dezember, im Januar abgegeben, ist zum 31.12. eine offene Verbindlichkeit; die Steuer entsteht mit Ablauf des Voranmeldungszeitraums (§ 13 Abs. 1 Nr. 1 Buchst. a und b UStG).
- **Berichtigung einer Voranmeldung:** Der Stand zeigt den berichtigten Betrag, auch wenn die Berichtigung erst im Folgejahr abgegeben wird. Als Fälligkeit gilt der spätere von gesetzlichem Termin (§ 18 Abs. 1 Satz 4 UStG) und Abgabe; Säumniszuschläge entstehen erst ab der Abgabe (§ 240 Abs. 1 Satz 3 AO).
- **Storno und Aufhebung:** Maßgeblich ist das Buchungsdatum der Gegenbuchung, nicht der Tag der Erfassung.

Anzahlungsketten bilanzierender Unternehmen, deren Schlussrechnung erst nach dem Stichtag ausgestellt wird, stehen mit dem noch nicht abgerechneten Rest als Forderung im Stand (§ 252 Abs. 1 Nr. 4 HGB). Bei bilanzierenden Unternehmen gehört eine offene Forderung aus einem Vorjahr in Inventar und Bilanz (§ 240 Abs. 2, § 242 HGB); in der EÜR wirkt ein offener Posten nicht auf den Gewinn (§ 4 Abs. 3, § 11 EStG).

Beide Summen stehen auch als Kacheln in der **Übersicht**; ein Klick führt zur Tabelle hier. Daneben zeigt die Übersicht den **Umsatz** des Vormonats netto: den Saldo der Konten des GuV-Postens „Umsatzerlöse“ ([§ 277 Abs. 1 HGB](https://www.gesetze-im-internet.de/hgb/__277.html)) nach Buchungsdatum, auch unbezahlt, gemindert um Stornos, Gutschriften und Skonti. Zinsen, Mahngebühren, Kursgewinne, Privatnutzung und Sachentnahmen fehlen dort, anders als in den Einnahmen der EÜR.

## Kunden

„Kunden“ rechnet aus festgeschriebenen Rechnungen, Zahlungen und Mahnungen und bucht nichts. Du wählst Jahr, Quartal, Monat oder mit „Von–bis“ einen freien Zeitraum über höchstens drei Kalenderjahre; er gilt nach Rechnungsdatum.

| Spalte | Bedeutung |
| --- | --- |
| Umsatz netto | Rechnungen des Kunden im Zeitraum, Stornos und Korrekturen verrechnet; der Anteil und derselbe Zeitraum ein Jahr früher stehen daneben |
| Rechnungen | Zahl der Rechnungen; stornierte zählen mit, Stornos und Korrekturen nicht |
| Zahlung nach | Durchschnitt der Tage vom Rechnungsdatum bis zur Zahlung |
| Über Fälligkeit | Durchschnitt der Tage nach der Fälligkeit; vor der Fälligkeit bezahlt zählt negativ |
| Pünktlich | Anteil der Rechnungen, die am Fälligkeitstag oder früher ganz bezahlt waren |
| Mahnungen | Zahl der Zahlungserinnerungen und Mahnungen zu den Rechnungen des Zeitraums |
| Ausgebucht | Zahl der Rechnungen mit Forderungsausfall und tatsächlich ausgebuchter Betrag, auch bei Teilausbuchungen; aufgehobene Ausbuchungen fallen weg |
| Status | Neu, Aktiv, Wiederkehrend oder Eingeschlafen, darunter das Datum der letzten Rechnung |

Ein Spaltenkopf sortiert, außer beim Anteil; ein zweiter Klick dreht die Richtung. Über der Tabelle filterst du nach Name und Status; darunter steht dann, welcher Teil des Gesamtumsatzes auf die gezeigten Kunden entfällt. Jede Zahl außer dem Anteil öffnet die Rechnungen, aus denen sie entsteht. „CSV“ lädt dieselben Zeilen in derselben Reihenfolge herunter ([CSV-Format](exporte.md#csv-format)).

Über der Rangliste steht, wie viel Umsatz die größten ein, drei und fünf Kunden bringen. Rechnungen ohne Kontakt fehlen in der Rangliste und stehen als Summe darunter.

### Status eines Kunden

Der erste zutreffende Status gilt:

| Status | Wer dazugehört |
| --- | --- |
| Eingeschlafen | Bekam regelmäßig Rechnungen, und die letzte ist länger her als eingestellt |
| Neu | Die erste Rechnung liegt im Zeitraum |
| Wiederkehrend | Bekommt regelmäßig Rechnungen |
| Aktiv | Alle übrigen mit einer Rechnung, einem Storno oder einer Korrektur im Zeitraum |

Regelmäßig heißt: Rechnungen in mindestens drei verschiedenen Kalendermonaten der zwölf Monate bis zur letzten Rechnung. Daraus folgt:

- Wer nur einmal im Jahr eine Rechnung bekommt, schläft nie ein.
- Bei zwei Rechnungen im Jahr entscheidet der Tag: 20.07.2025, 15.01.2026 und 10.07.2026 sind regelmäßig, mit dem 05.07.2025 statt des 20.07. nicht.
- Wer 2024 jeden Monat eine Rechnung bekam und danach nur noch eine am 20.11.2025, ist nicht mehr regelmäßig. 2026 steht er deshalb nicht als eingeschlafen in der Tabelle.

Es zählen festgeschriebene Rechnungen, auch Abschlags- und Schlussrechnungen; Entwürfe, Stornos und Korrekturen zählen nicht. Eine stornierte Rechnung zählt ab dem Tag des Stornos nicht mehr; ein vergangener Zeitraum behält so seinen Status, außer eine Ersatzrechnung kommt später dazu. Eine [Ersatzrechnung](rechnungen-korrigieren.md#rechnung-für-dieselbe-leistung-austauschen) zählt mit dem Datum der ursprünglichen Rechnung.

Im Seitenkopf stellst du ein, nach wie vielen Monaten ohne Rechnung ein Kunde als eingeschlafen gilt; vorgegeben sind drei. Gerechnet wird bis heute, bei einem vergangenen Zeitraum bis zu seinem letzten Tag. Beispiel: Rechnungen am 15. Januar, 15. Februar und 15. März, dann keine mehr. Bis zum 15. Juni ist der Kunde nicht eingeschlafen, ab dem 16. Juni schon. Eingeschlafene Kunden stehen auch ohne Rechnung im Zeitraum in der Tabelle.

Eine Rechnung mit künftigem Datum gehört sofort zum Umsatz ihres Zeitraums, für den Status zählt sie erst ab ihrem Tag. Hat der Kunde bis heute keine andere, zählt sie schon vorher: Wer im Juli nur eine Rechnung vom 20. Dezember hat, ist im laufenden Jahr neu, und das Datum der letzten Rechnung ist der 20. Dezember.

Rechnungen aus dem [Archiv](umzug.md) einer früheren Software zählen hier nicht, außer übernommenen [offenen Posten](umzug.md#schritt-3-offene-posten-übernehmen). Nach einem Umzug kann ein alter Kunde deshalb zunächst als neu erscheinen.

### Zahlungsdauer

Die Zahlungsdauer zählt nur ganz bezahlte, nicht stornierte Rechnungen (auch überzahlte); offene überfällige Rechnungen gehen nicht ein, ein Kunde mit einer solchen kann also 100 % pünktlich zeigen. Bei einer ersetzten Rechnung zählen Datum und Frist der ursprünglichen. Bei Teilzahlungen gewichtet jeder Eingang seinen Betrag; als Zahltag gilt der Buchungstag des Bankumsatzes bzw. der Kasse. Rückzahlungen und Rücklastschriften mindern die jüngsten vorherigen Eingänge zuerst; ein zurückgegebener Einzug verkürzt die Zahlungsdauer nicht. Ein Skonto ist kein Eingang: Zahlt der Kunde in der Skontofrist, zählt die Rechnung als pünktlich. Verrechnungen mit einer Gutschrift bewegen kein Geld und zählen nicht als Zahlung.

## Verträge

„Verträge“ zeigt, was im Monat fest hereinkommt und hinausgeht: Einnahmen aus aktiven [wiederkehrenden Rechnungen](rechnungen.md#wiederkehrende-rechnungen), Ausgaben aus aktiven [Dauerbelegen](belege.md#dauerbelege). Oben stehen feste Einnahmen, feste Ausgaben und die Differenz je Monat und im Jahr, darunter beide Listen. Die Seite bucht nichts; die Steuerberatung sieht sie auch.

Ein Beispiel: Drei Wartungsverträge zu 89 € im Monat und ein Hosting zu 240 € im Jahr ergeben 287 € feste Einnahmen je Monat. Software zu 49 € im Monat und eine Versicherung zu 360 € im Jahr ergeben 79 € feste Ausgaben, bleiben 208 €.

- **Auf den Monat umgerechnet:** Der Betrag je Termin wird durch die Monate des Intervalls geteilt, vierteljährlich also durch 3, jährlich durch 12. Wochen zählen mit 52 Wochen im Jahr. Gerundet wird erst die Summe, sie kann deshalb um Cents von den gezeigten Zeilen abweichen.
- **Netto:** Einnahmen stehen ohne Umsatzsteuer da, auch wenn die Vorlage Bruttopreise hat. Bei Ausgaben fällt nur die Vorsteuer weg, die du nach den Firmendaten heute abziehen kannst, bei [mehreren Betrieben](buchhaltung.md#mehrere-betriebe) je Position nach dem Betrieb. Für Kleinunternehmer, [ohne Vorsteuerabzug](belege.md#ohne-vorsteuerabzug) und ohne Umsatzsteuer im Dokument zählt der Bruttobetrag. Ein Anteil, den du am einzelnen Beleg einträgst, zählt hier nicht.
- **Privatanteil:** Er zählt nicht zu den Ausgaben und steht unter dem Lieferanten. Ein ganz privater Dauerbeleg fehlt.
- **Was zählt:** jede aktive Vorlage ab dem Anlegen, auch wenn ihr erster Termin noch kommt. Pausierte, inaktive und beendete fehlen, ebenso solche, vor deren Ende kein Termin mehr liegt: Ein jährlicher Vertrag fällt also mit seinem letzten Termin heraus, auch wenn er noch Monate läuft.
- **Endet bald:** Verträge, die in den nächsten 90 Tagen enden, stehen oben. Danach folgt der höchste Betrag je Monat.
- **Regelmäßige Abbuchungen ohne Dauerbeleg:** Erkennt Haben auf dem Konto eine [regelmäßige Abbuchung](bank.md#regelmäßige-abbuchung-dauerbeleg-vorschlagen), steht sie unter den Zahlen zum Anlegen bereit. Mitgerechnet wird sie erst als Dauerbeleg. Die Steuerberatung sieht diese Vorschläge nicht.
- **Markenprofil:** Ab zwei [Markenprofilen](beleggestaltung.md#markenprofile) filterst du die Einnahmen danach. Ohne eigenes Profil gilt das des Kunden, sonst das Standardprofil. Die drei Zahlen oben gelten immer für die ganze Firma.

## EÜR als CSV

„EÜR als CSV“ lädt `EÜR-<Jahr>-<Firma>.csv` (Firma: der Name aus den Firmendaten) mit allen Zeilen der Tabelle, den beiden Summen, dem Ergebnis und nachrichtlich den nicht abziehbaren Beträgen (30 % der Bewirtung, Geschenke über 50 €, Gewerbesteuer), im [CSV-Format der Exporte](exporte.md#csv-format). Excel und LibreOffice öffnen sie mit Doppelklick.

Bei eingeschalteten [Betrieben](buchhaltung.md#mehrere-betriebe) lädt `/api/auswertungen/<Jahr>?betrieb=<id oder Name>` die EÜR eines Betriebs, als `EÜR-<Jahr>-<Betrieb>-<Firma>.csv`; ohne `betrieb` bleibt es die gemeinsame EÜR. Ein unbekannter Betrieb ergibt `404`.

## Grenzen

Die Auswertung ist eine Vorschau und ersetzt nicht die Anlage EÜR. Bekannte Lücken:

- Die Auswertung nennt keine Zeilennummern der Anlage EÜR; die ordnet Haben unter [Jahreserklärungen](jahreserklaerung.md#anlage-eür) zu.
- Bei Regelbesteuerten landen Umsätze zu 0 %, Reverse Charge, Drittland und steuerfreie Umsätze gemeinsam unter „Umsatzsteuerfreie und nicht steuerbare Betriebseinnahmen“.
- Bei Soll und einer [Vorauszahlung](rechnungen.md#vorauszahlung-auf-normale-rechnungen) berichtigt die EÜR Netto und Umsatzsteuer schon, wenn die Rechnung durch die Verrechnung erledigt ist, die Voranmeldung erst mit der Leistung. Liegt der Jahreswechsel dazwischen, stimmen beide nur über beide Jahre zusammen überein.
- Bei GmbH und UG zählt eine übernommene Buchung ohne Forderung oder Verbindlichkeit mit ihrem Datum, auch eine Abschlussbuchung ohne Zahlung wie eine Rückstellung.
- Private Kfz-Nutzung rechnet Haben nur nach der 1-%-Regel ([Anlagen](anlagen.md)), ein Fahrtenbuch fehlt. Für das häusliche Arbeitszimmer gibt es die Jahrespauschale und die Kategorie `arbeitszimmer` ([Pauschalen](pauschalen.md#arbeitszimmer-jahrespauschale)); ob es den Mittelpunkt deiner Arbeit bildet, prüft Haben nicht.

> [!NOTE]
> Lass die EÜR vor der Abgabe von deiner Steuerberatung prüfen, besonders im ersten Jahr mit Haben und wenn du Altbestand aus Lexoffice übernommen hast.

## Exporte

<a id="datev-export-für-die-steuerberatung"></a>
<a id="personenkonten"></a>
<a id="jahresexport"></a>
<a id="aufbewahrung"></a>
DATEV-Export mit Personenkonten, Jahresarchiv und Aufbewahrung stehen unter [Exporte](exporte.md): [DATEV-Export](exporte.md#datev-export-für-die-steuerberatung), [Personenkonten](exporte.md#personenkonten), [Jahresexport](exporte.md#jahresexport), [Aufbewahrung](exporte.md#aufbewahrung).
