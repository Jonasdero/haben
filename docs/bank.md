---
title: "Bankimport und Abgleich: Umsätze automatisch zuordnen"
description: >-
  Kontoumsätze über Enable Banking oder FinTS abrufen oder als Datei (etwa CAMT oder CSV) importieren und
  Rechnungen, Belegen oder Buchungen zuordnen – mit Vorschlägen.
---

# Bankimport und Abgleich

Unter **Bank** holst du die Umsätze automatisch über Enable Banking oder FinTS ab oder importierst Kontoauszüge als Datei, und ordnest jeden Umsatz einer Rechnung, einem Beleg oder einer direkten Buchung zu, eindeutige Zahlungseingänge, Rücklastschriften und Umbuchungen zwischen deinen Konten auf Wunsch auch [automatisch](#eindeutige-zahlungseingänge-automatisch-zuordnen). Haben schlägt passende offene Posten mit Begründung vor. Jede Zuordnung erzeugt sofort eine festgeschriebene Buchung. Die Zugänge zu Banken und Zahlungsdienstleistern verwaltest du unter **Einstellungen › Bank** (siehe [Verbindungen](#verbindungen)).

Wählst du einen Umsatz aus, zeigt das Feld rechts Name und Betrag, Datum, Verwendungszweck und IBAN. Wertstellung (an einem anderen Tag), Bankreferenz und der offene Rest erscheinen, wenn es sie gibt. Die importierten Angaben lassen sich nicht ändern. Unten steht die erste Seite des Belegs; ein Klick öffnet ihn groß. Auf schmalen Bildschirmen steht das Feld unter der Liste; beim Antippen eines Umsatzes scrollt die Seite dorthin.

Die Zuordnung beginnt mit dem passenden Vorschlag, sonst mit der Auswahl **Rechnung oder Beleg wählen**, auch wenn noch keine offenen Posten vorhanden sind. Alles andere steht hinter dem Pfeil am Hauptknopf, für Buchungen ohne Rechnung **Direkt buchen**; dort erscheinen auch gelernte Direktbuchungsvorschläge. Warum ein Vorschlag passt und was die Buchung bewirkt, steht hinter dem Fragezeichen daneben.

## Konten und Verbindungen

Oben stehen alle Konten als Kacheln mit Name, Zeitpunkt des letzten Stands, Saldo und offenen Umsätzen. **Alle Konten** nennt die Summe, wenn jedes Konto einen vollständigen Saldo hat.

- **Beim Öffnen:** Ab zwei Konten zeigt **Bank** alle. Soll stattdessen immer ein Konto ausgewählt sein, wähle unter **Einstellungen › Bank** an seiner Zeile **⋯ › Beim Öffnen von Bank zeigen**; derselbe Punkt nimmt die Wahl zurück. Die Wahl gilt für alle Benutzer. Ein Link auf ein Konto oder auf **Alle Konten** geht vor; ein Link auf einen Umsatz eines anderen Kontos zeigt **Alle Konten**. Stilllegen oder Ausschließen nimmt die Wahl zurück.

- **Seitenkopf:** Rechts steht zum gewählten Konto, woher der Stand kommt („FinTS · heute 06:00“), daneben **Jetzt abrufen** oder **Datei importieren** und unter **⋯** alles Weitere. Wo Haben keine Datei annimmt, steht dort bei Google Play und App Store **Abruf einrichten** bzw. **Verbindung bearbeiten**, bei SumUp **Umsatz eintragen …**.
- **Ohne vollständigen Saldo:** Ein Zahlungsdienstleister ohne [Anfangsbestand](bank-zahlungsdienstleister.md) zeigt auf der Kachel „Summe seit …“. Ein Bankkonto ohne Salden im Auszug hat erst mit [Anfangsbestand](bank-von-hand.md#anfangsbestand) einen Saldo.
- **Problem:** Die Kachel zeigt den Status, und darunter steht, was du tun kannst. Bei Google Play, App Store, Etsy oder Amazon führt **Zur Store-Verbindung** bzw. **Zur Verbindung** direkt zu den Einstellungen. Ein [stillgelegtes Konto](#konto-stilllegen) zeigt nie einen Status, sondern „Stillgelegt seit …“.

| Status | Wann |
| --- | --- |
| Fehlgeschlagen | Der letzte Abruf über FinTS, Enable Banking, Stripe, PayPal, Google Play, den App Store, Etsy oder Amazon ist fehlgeschlagen. |
| Abgelaufen, Läuft ab | Die Zustimmung bei der Bank ist abgelaufen oder läuft in den nächsten 14 Tagen ab, ab 7 Tagen vorher hervorgehoben. |
| Freigabe nötig | Die Bank wartet bei FinTS auf eine TAN oder Freigabe in der App. |
| Konflikt | Der Abruf hat [Konflikte](#konflikt-klären), die auf deine Entscheidung warten. |
| Veraltet | Seit mehr als sieben Tagen gab es weder einen Import noch einen erfolgreichen Abruf. Bei [Google Play und dem App Store](bank-zahlungsdienstleister.md#google-play-und-app-store) zählt auch ein erfolgreicher Abruf ohne neuen Monatsbericht. Bei [Etsy](bank-zahlungsdienstleister.md#etsy-zahlungsverlauf-über-die-api) und [Amazon](bank-zahlungsdienstleister.md#amazon-abrechnungen-über-die-sp-api) gilt dasselbe, aber erst nach dem gewählten Abrufrhythmus plus sieben Tage. |

### Verbindungen

Die Verbindungen unter **Einstellungen › Bank** zeigen vorhandene Konten und eingerichtete Dienste, dazu Banken, deren Freigabe fehlschlug oder deren Konten du noch nicht gewählt hast; ohne Verbindungen bleibt die Liste leer. Unter **Konten hinzufügen › Bank hinzufügen** findest du auch Vivid Business. Google Play, App Store, Etsy und Amazon stehen unter **Zahlungsdienstleister hinzufügen**.

**Alle abrufen** ruft die Verbindungen mit Abruf am Konto nacheinander ab. Solange der Abruf läuft, sind die Aktionen für FinTS auf der Seite gesperrt. Wartet eine FinTS-Bank auf dich, etwa auf eine TAN, hält **Alle abrufen** dort an. Nach der Freigabe oder **Abbrechen** nennt Haben die FinTS-Banken, die noch fehlen, außer denen mit **Fehlgeschlagen**; du holst sie mit **Jetzt abrufen**. Solange du einen Zugang zu FinTS einrichtest oder änderst oder eine Freigabe offen ist, ist **Alle abrufen** gesperrt. Berichte von Google Play und dem App Store holst du unter **Stores und Marktplätze**.

Banken und Zahlungsdienstleister stehen in Tabellen mit Konto, Abruf, offenen Umsätzen und Status; Konten mit Problem stehen oben. Kontostände und Dateiimport findest du nur unter **Bank**, nicht hier. Eingerichtete **Stores und Marktplätze** stehen darunter eingeklappt. Unter den eingerichteten Stores und Marktplätzen steht das **Abrufprotokoll** als eingeklappte, höhenbegrenzte Liste aufklappbarer Zeilen; es filtert nach Zeitraum, Anbieter und Ergebnis und lädt ältere Läufe über **Mehr anzeigen** nach. Danach folgen die [stillgelegten](#konto-stilllegen) und die [ausgeschlossenen Konten](#fremdes-konto-ausschließen). Unter den Verbindungen steht dort der Zugang der Installation zu Enable Banking und FinTS. Alte Links auf Geld › Verbindungen führen hierher.

Das **Abrufprotokoll** führt je Lauf Zeitpunkt, Anbieter, Auslöser, Ergebnis und Zahl der neuen Transaktionen bzw. Kurse. Aufgeklappt nennt es den bereinigten Fehlertext, ohne Zugangsdaten, ohne die Werte einer gescheiterten Datenbankabfrage und auf 4.000 Zeichen gekürzt, und die betroffenen Konten bzw. Amazon-Reports; ein Fehler von gestern bleibt dort auch nach einem gelungenen Lauf erhalten.

<img src="screenshot-bank.png#only-light" alt="Bankabgleich mit Umsatzliste links und rechts dem ausgewählten Zahlungseingang, dem Vorschlag Rechnung 2026-003 und dem Bild der Rechnung" width="900">
<img src="screenshot-bank-dunkel.png#only-dark" alt="Bankabgleich mit Umsatzliste links und rechts dem ausgewählten Zahlungseingang, dem Vorschlag Rechnung 2026-003 und dem Bild der Rechnung" width="900">

## Automatischer Abruf

Unter **Verbindungen** öffnet **Konten hinzufügen** ein Menü: **Bank hinzufügen**, **Zahlungsdienstleister hinzufügen** ([geführte Einrichtung](bank-zahlungsdienstleister.md), für jeden Anbieter, mit API oder Exportdatei) und **Konto ohne Abruf anlegen** (ein Bankkonto mit IBAN oder eine [Kreditkarte](#kreditkarte)). **Datei importieren** findest du am ausgewählten Konto ohne automatischen Abruf, auch bei verbundenem Etsy oder Amazon, und unter **Alle Konten**, sobald es ein solches Konto gibt. Für Google Play, App Store und SumUp nimmt Haben [keine Datei](bank-zahlungsdienstleister.md) an. **Bank hinzufügen** fragt **Wie verbinden?**:

- **Online-Banking über Enable Banking (PSD2):** für die meisten Banken in Europa; braucht den Zugang zu Enable Banking unter **Einstellungen › Bank** ([Anbindungen](installation-anbindungen.md#kontoabruf-enable-banking)).
- **FinTS (PIN/TAN):** vor allem für Sparkassen, Volks- und Raiffeisenbanken; im offiziellen Image ohne Einrichtung, siehe [FinTS und Vivid](#fints-und-vivid).
- **Kontoauszüge als Datei (CSV/CAMT):** geht immer; **Weiter** öffnet das Formular für ein Konto ohne Abruf, die Umsätze importierst du danach ([So gehst du vor](#so-gehst-du-vor)).
- **Vivid Business:** **Weiter** öffnet die Einrichtung mit API-Schlüssel unter **Verbindungen** ([Vivid einrichten](installation-anbindungen.md#kontoabruf-über-vivid)).

Was auf deiner Installation nicht eingerichtet ist, steht ausgegraut mit dem, was fehlt.

1. **Online-Banking über Enable Banking** wählen, **Weiter**, dann die Bank suchen und auswählen; bietet sie beides an, mit Geschäfts- oder Privatkonto. Unter **Umsätze abrufen ab** steht der Jahresbeginn; beginnt deine Buchhaltung in Haben später, etwa nach einem Umzug, trägst du hier diesen Tag ein.
2. **Weiter zur Bank** führt zur Anmeldeseite deiner Bank. Dort meldest du dich an, bestätigst mit TAN und wählst die Konten aus.
3. Die Bank leitet zurück zu Haben. Gibt sie mehr als ein Konto frei, hakst du an, welche Haben übernimmt, etwa nicht das private Girokonto unter demselben Zugang, und klickst **Übernehmen**. Nach **Abbrechen** steht die Verbindung unter **Verbindungen** auf **Wahl offen**, mit dem Knopf **Konten wählen**, bis die Zustimmung abläuft.

    - **Vorgewählt** sind alle; verbindest du dieselbe Bank mit derselben Kontoart noch einmal, die, die Haben dort bisher abruft. Ein [ausgeschlossenes](#fremdes-konto-ausschließen) oder [stillgelegtes Konto](#konto-stilllegen) ist nie vorgewählt.
    - **Nicht wählbar:** Ein Konto mit [externer Quelle](#externe-quelle) steht ausgegraut mit dem Grund. Konten ohne IBAN (Kreditkarten) und in Fremdwährung fehlen in der Liste; der Hinweis darunter nennt sie.

4. Haben ordnet die gewählten Konten über die IBAN zu, legt fehlende an, etwa als „Finom Geschäftskonto …7890“, und holt sofort die ersten Umsätze.

Danach ruft Haben jede Verbindung einmal täglich ab, im Hintergrund und ohne dass du angemeldet sein musst. **Jetzt abrufen** holt die Umsätze sofort; mit eigenem Recht startet auch ein [KI-Assistent](ki-assistenten.md#bankabgleich-im-gespräch) den Abruf.

Je Bankverbindung läuft immer nur ein Abruf. Läuft schon einer oder wartet der einer anderen Person auf die Freigabe der Bank, sagt dir **Jetzt abrufen** das, und der tägliche Abruf versucht es beim nächsten stündlichen Lauf wieder. Wartet dein eigener, beendet **Jetzt abrufen** ihn und beginnt neu.

**Zugang ändern** bei FinTS geht auch, während der tägliche Abruf oder der einer anderen Person läuft, und meldet sich dabei selbst bei der Bank an. Einen Abruf, der noch auf eine Freigabe wartet, beendet es.

Die Wahl der Konten änderst du ohne neue Anmeldung unter **Verbindungen** mit **⋯ › Konten wählen …**.

- Ein abgewähltes Konto ruft Haben nicht mehr ab, seine Umsätze bleiben.
- Ein Konto, das du bei der Bank später eröffnest, erscheint erst nach **Neu anmelden**.
- Deine Zustimmung bei der Bank gilt für alle freigegebenen Konten, auch die abgewählten; einschränken lässt sie sich nur bei der Bank.

### Zustimmung

Die Freigabe gilt nach PSD2 höchstens 180 Tage, bei manchen Banken weniger; das Datum steht an der Verbindung. Zwei Wochen vor Ablauf steht **Läuft ab** an Karte und Zeile, dazu der Knopf **Neu anmelden**: dieselbe Anmeldung bei der Bank noch einmal, mit der Wahl der Konten wie oben. Der Abruf macht danach dort weiter, wo er aufgehört hat. Hast du die Freigabe im Online-Banking widerrufen, steht die Verbindung auf **Abgelaufen**.

Beginnst du das Verbinden noch einmal, während Haben die erste Freigabe speichert, geht diese nicht verloren. Nur wenn der zweite Versuch bei derselben Bank und Kontoart früher fertig wird, speichert Haben die erste nicht und sagt das.

**Trennen** beendet die Zustimmung auch bei Enable Banking. Die schon abgerufenen Umsätze bleiben.

Läuft Haben mit einem neuen `HABEN_ENCRYPTION_KEY`, etwa nach einer Wiederherstellung ohne den alten, trägst du den Zugang zu Enable Banking unter **Einstellungen › Bank** neu ein, außer er steht in der Umgebung. Danach ruft Haben die Konten weiter ab, und auch **Neu anmelden** und **Trennen** gehen wie sonst. Nur die alte Zustimmung kann Haben dann nicht mehr beenden: Sie läuft bei der Bank von selbst ab; sofort beendest du sie mit dem Widerruf im Online-Banking.

### Welche Umsätze abgerufen werden

- **Neues Konto:** ab dem 1. Januar des laufenden Jahres oder ab dem Tag unter **Umsätze abrufen ab**. Manche Banken geben nur etwa 90 Tage zurück; dann holt Haben die letzten 89 Tage, nie aber Tage vor dem gewählten. Ältere Umsätze importierst du als Datei.
- **Konto schon per Datei importiert:** Der erste Abruf beginnt am Tag nach dem letzten vorhandenen Umsatz, höchstens aber heute ([Datei und Abruf mischen](#datei-und-abruf-mischen)); Umsätze mit einem Datum nach heute meldet der Dateiimport als Hinweis. Lehnt die Bank diesen Zeitraum ab, meldet Haben einen Fehler, statt eine Lücke zu lassen.
- **Folgeabrufe** beginnen sieben Tage vor dem letzten Abruf, damit spät gebuchte Umsätze ankommen; schon abgerufene erkennt Haben wieder. Eine Datei verschiebt den Beginn nur, wenn sie lückenlos an den letzten Abruf anschließt ([Datei und Abruf mischen](#datei-und-abruf-mischen)).
- **Zustimmung erneuert:** Der Abruf macht dort weiter, wo er aufgehört hat. Ein Konto, das noch nie abgerufen wurde, beginnt an dem Tag, den du beim Verbinden unter **Umsätze abrufen ab** gewählt hast; einen anderen wählst du über **Bank hinzufügen**.
- **Vorgemerkte Umsätze** stehen grau über der Liste, soweit die Bank sie nennt, mit dem Stand des letzten Abrufs. Du kannst sie suchen und nach Zeitraum filtern, aber nicht zuordnen; in Kontostand, Auswertungen und Bankdateien des Exports fehlen sie. Jeder Abruf ersetzt sie: Was die Bank bucht, wird ein normaler Umsatz, was sie verwirft, verschwindet.
- **Vorgemerktes kann fehlen:** Über FinTS nennt es nur eine Bank, die CAMT schickt. Läuft die Zustimmung ab oder lehnt die Bank den Zugang ab, entfernt Haben es bis zum nächsten gelungenen Abruf. Bei FinTS genügt dafür ein abgelehnter Abruf oder eine TAN beim Abruf im Hintergrund oder durch den KI-Assistenten. Wechselst du den Anbieter des Abrufs, fehlt es bis zum ersten gelungenen Abruf. Eine ältere Vormerkung kann bis zur Buchung fehlen, wenn die Bank auch Vorgemerktes auf den abgefragten Zeitraum beschränkt.
- **Vorgemerktes und Dateien:** Importierst du bei bestehender Verbindung eine Datei mit dem gebuchten Umsatz, steht er bis zum nächsten Abruf doppelt da, gebucht und vorgemerkt.
- **Vorgemerktes im Änderungsprotokoll:** Dort stehen Konto, Tag, Betrag und Zeitpunkt, auch wenn die Bank den Umsatz verwirft. Gegenseite, IBAN und Zweck speichert das Protokoll nicht.
- **Stornierte und abgelehnte Umsätze** kommen nie.
- **Kontostand:** der gebuchte Saldo der Bank, nie der verfügbare mit Vormerkungen oder Kreditlinie.
- **Nicht abgerufen** werden Konten ohne IBAN, etwa Kreditkarten, und Konten in Fremdwährung, weil Haben nur in Euro bucht.

Jeder Abruf wird wie eine Datei als Import gespeichert, mit Zeitraum und Kontostand. Die Bank zählt jeden Zugriff ohne dich; deshalb ruft Haben im Hintergrund höchstens einmal in 20 Stunden ab, auch nach einem Fehler.

#### Konflikt klären

Liefert die Bank einen schon übernommenen Umsatz mit anderem Betrag oder Buchungstag, ändert Haben den gespeicherten nicht und übernimmt für dieses Konto nichts mehr, bis du entschieden hast; die anderen Konten laufen weiter. An Karte und Zeile steht **Konflikt**.

**Klären** im Hinweis über der Liste oder an der Zeile unter **Verbindungen** zeigt den bisherigen Umsatz mit seiner Zuordnung neben dem neuen, mit zwei Wegen. Überschrieben wird nie, und zurücknehmen lässt sich die Entscheidung nicht.

- **Bisherigen Umsatz behalten:** Haben merkt sich die neuen Angaben und legt nichts an.
- **Als weiteren Umsatz übernehmen:** Haben legt den gelieferten Umsatz zusätzlich an. Der bisherige bleibt mit seinen Zuordnungen stehen; beide zeigen einen Hinweis auf den anderen.

Danach übernimmt der nächste Abruf das Konto wieder.

#### Wenn etwas schiefgeht

| Status | Was du tust |
| --- | --- |
| Fehler an der Verbindung, nur ein Konto steht | Die Bank lehnt den Zeitraum für dieses Konto ab, etwa weil er zu lang ist. Fehlende Tage als Datei importieren und in der Meldung **Trotzdem übernehmen** wählen ([Datei nach dem Stichtag](#datei-und-abruf-mischen)); der nächste Abruf beginnt nach dem letzten Umsatz der Datei. |
| Meldung nach dem Abruf, Bank nicht erreichbar | Nichts: Der nächste planmäßige Abruf versucht es wieder. |
| **Abgelaufen** | Zustimmung abgelaufen oder widerrufen: **Neu anmelden**. |
| **Fehlgeschlagen** an einer Zeile „kein Konto in Haben“ | Das Verbinden hat nicht geklappt, der Grund steht dabei: **Neu anmelden**. Die Zeile verschwindet, sobald ein neuer Versuch bei derselben Bank mit derselben Kontoart gelingt; scheitert er wieder, ersetzt er sie. |

### FinTS und Vivid

<a id="abruf-über-fints"></a>Über FinTS holt Haben die Umsätze mit PIN und TAN direkt bei der Bank, ohne Enable Banking; die Registrierungsnummer bringt das offizielle Image mit ([Kontoabruf über FinTS](installation-anbindungen.md#kontoabruf-über-fints)). FYRST meldest du mit dem [Zugang der Postbank](installation-anbindungen.md#die-fints-adresse-der-bank) an. Unter **Banken** steht auch [Vivid Business](installation-anbindungen.md#kontoabruf-über-vivid), eingerichtet per API-Schlüssel.

### Externe Quelle

Ein eigener Dienst kann Zahlungen eines Anbieters, etwa eines Marktplatzes, über die [REST-API](api.md#bankumsätze) als Umsätze in ein Konto liefern. Dafür trägst du unter **Verbindungen** an der Zeile des Kontos mit **⋯ › Externe Quelle hinzufügen …** Anbieter und Kennung des Kontos beim Anbieter ein, so wie der Dienst sie liefert. Der Stichtag ist der erste Tag, den Haben annimmt; leer gilt der Tag nach dem letzten Umsatz, ohne Umsätze heute.

Ein Konto hat höchstens eine Quelle: Mit Bank-, Etsy-, PayPal- oder Stripe-Abruf bekommt es keine externe, und umgekehrt. Einen geänderten Umsatz klärst du wie einen [Konflikt](#konflikt-klären) beim Bankabruf.

## Unterstützte Formate

| Format | Was du beachten musst | Eigene IBAN in der Datei | Salden |
| --- | --- | --- | --- |
| DKB-CSV | aktuelles Format und Export bis 2023 | ja | aus dem Kontostand im Dateikopf, wenn sein Datum passt |
| N26-CSV | Konto vorher anlegen | nein | nein |
| Swan-CSV | – | ja | aus dem Kopfblock |
| BW-Bank-CSV ([Baden-Württembergische Bank](https://www.bw-bank.de/)) | nur der Export **Excel (CSV-CAMT V8)**; andere Exporte lehnt Haben mit der Bitte um einen neuen ab | ja | nein |
| Commerzbank-CSV | im Online-Banking bei den Umsätzen **PDF / CSV**, Format CSV ([Commerzbank-Hilfe](https://www.commerzbank.de/service/wie-kann-ich-meine-umsaetze-exportieren/)); Gegen-IBAN nur bei Ausgängen | ja | nein |
| ING-CSV | Umsatzanzeige als CSV; ein exportiertes Suchergebnis bringt keine Salden; keine Gegen-IBAN | ja | aus der Spalte „Saldo“, wenn sie lückenlos aufgeht |
| C24-CSV | `Transaktionen.csv` je Konto oder Pocket; Konto vorher anlegen | nein | nein |
| Consorsbank-CSV | Konto vorher anlegen | nein | aus dem Kopfblock |
| Volks- und Raiffeisenbank (CSV) | – | ja | aus der Spalte „Saldo nach Buchung“, wenn sie lückenlos aufgeht |
| easybank-Kreditkarte (Excel, `Umsätze.xlsx`) | nur in eine [Kreditkarte](#easybank-kreditkarte-excel) | ja | Endsaldo aus Verfügungsrahmen und Kreditrahmen |
| Deutsche Bank, Norisbank und Postbank (CSV) | Norisbank: **Finanzübersicht**, Konto, Drei-Punkte-Menü, **Als CSV exportieren**; Export bis Anfang 2024: Konto vorher anlegen; noch ältere über die [Spaltenzuordnung](bank-spaltenzuordnung.md) | ja (bis Anfang 2024 nein) | Anfangs- und Endstand, wenn die Summe aufgeht |
| CAMT.053 (XML) | nur der Tagesauszug; CAMT.052 und CAMT.054 lehnt Haben ab | ja | Anfangs- und Endsaldo des Auszugs |
| PayPal, Stripe, Shopify Payments, eBay, Etsy, Amazon | Export des Anbieters in das Konto des [Zahlungsdienstleisters](bank-zahlungsdienstleister.md) | nein | Anfangsbestand plus Umsätze |
| ING Business (CSV) | **Umsatzübersicht**, Export für DATEV; Zuordnung vorbelegt, Konto wählen ([ING Business](bank-spaltenzuordnung.md#ing-business)) | nein (der Export nennt sie, Haben liest sie nicht) | nein |
| Andere Bank (CSV) | Spalten einmal selbst zuordnen ([Andere Banken](bank-spaltenzuordnung.md)) | nein | nein |

Bank und Format erkennt Haben am Inhalt, nicht am Dateinamen. Beim Lesen gilt außerdem:

- Vorgemerkte Umsätze überspringt Haben und meldet ihre Anzahl.
- Weist eine CAMT-Datei einen Abgang als Rückgabe aus, steht das als Buchungsart am Umsatz, mit dem Grund der Bank (etwa „Rückgabe AM04“).
- CAMT-Sammelbuchungen mit eigenen Einzelbeträgen werden in einzelne Umsätze aufgeteilt.
- Sagt eine CAMT-Datei bei einem Umsatz oder Saldo nicht eindeutig, ob er im Plus oder im Minus ist, lehnt Haben sie ab. Importiere dann den CSV-Export der Bank.
- Eine Datei mit Umsätzen mehrerer Konten lehnt Haben ab; exportiere je Konto bzw. Pocket eine Datei.
- Ohne Gegen-IBAN (Commerzbank-Eingänge, ING, Umbuchungen zwischen C24-Pockets) zählen für die [Vorschläge](#vorschläge) Betrag, Rechnungsnummer und Name; einen [Geldtransit](#vorschläge-ohne-rechnung-und-geldtransit) wählst du dort selbst, außer Haben erkennt die [Sammelabbuchung einer Kreditkarte](#kreditkarte) am Text.
- Bei CAMT.053 von Vivid Business liest Haben Name und IBAN der Gegenpartei aus dem Freitext des Umsatzes.
- Fremdwährungen in der Datei werden gemeldet; Bankkonten führt Haben nur in Euro. Rechnungen und Belege in Fremdwährung gleichst du mit dem Euro-Betrag aus ([Kursdifferenz](#kursdifferenz-bei-fremdwährung)).

## So gehst du vor

1. Bei deiner Bank die Umsätze in einem [unterstützten Format](#unterstützte-formate) exportieren.
2. Das Konto unter **Verbindungen › Konten hinzufügen › Bank hinzufügen › Kontoauszüge als Datei** anlegen. Unter **Bank** das Konto wählen und oben rechts auf **Datei importieren** klicken (bis 50 Dateien auf einmal, bis 20 MB je Datei). Unter **Alle Konten** fragt **Datei importieren …** zuerst nach dem Konto.
    - Eine gespeicherte [Spaltenzuordnung](bank-spaltenzuordnung.md) gilt für dieses Konto.
    - Nennt die Datei eine andere IBAN als das gewählte Konto, bricht der Import ab; eine Kreditkarte ohne IBAN nimmt die [easybank-Datei](#easybank-kreditkarte-excel) an und übernimmt deren IBAN. Dateien ohne IBAN (etwa N26, C24 oder Consorsbank) landen ebenfalls im gewählten Konto. Den Export eines Zahlungsdienstleisters importierst du in dessen [Konto](bank-zahlungsdienstleister.md).
3. Haben meldet je Datei „… neue Umsätze für …“ und wie viele schon vorhanden waren, dazu Hinweise und eine eventuelle Lücke. Kennt Haben die Bank nicht, ordnest du die Spalten einmal zu ([Andere Banken](bank-spaltenzuordnung.md)).
4. Links die offenen Umsätze durchgehen, rechts zuordnen.

### Name und Zweck

**⋯ › Name und Zweck …** beim gewählten Konto oder an der Zeile unter **Verbindungen** ändert Name, Zweck und bis zur ersten Buchung das [Sachkonto](#sachkonto), bei einer [Kreditkarte](#kreditkarte) die letzten vier Ziffern (eine noch fehlende IBAN trägst du hier einmal nach), beim Zahlungsdienstleister auch den [Anfangsbestand](bank-zahlungsdienstleister.md), bei einem Bankkonto ohne Salden im Auszug [seinen](bank-von-hand.md#anfangsbestand). Der Name ist nur Anzeige: Spätere Importe findet Haben weiter über die IBAN, bei einer Kreditkarte ohne IBAN über das gewählte Konto.

Der Zweck sagt Haben, wofür ein Konto dient, etwa ein Steuerkonto, auf das du die Umsatzsteuer zurücklegst:

| Zweck | Wirkung |
| --- | --- |
| Geschäftskonto (Standard) | sein Kontostand steht in der Übersicht |
| Steuerkonto | Vorbelegung für [Bankverbindung ändern](finanzamt.md#bankverbindung-ändern); Lastschriften und Erstattungen der Umsatzsteuer bekommen „Umsatzsteuer-Voranmeldung (Zahlung oder Erstattung)“ als Vorschlag; die Übersicht zeigt den Stand neben der noch offenen Zahllast, auch aus abgelaufenen Zeiträumen ohne Voranmeldung, und warnt, wenn er nicht reicht; im Einzelunternehmen zählt sein Stand für die [Steuer-Rücklage](liquiditaet.md#steuer-rücklage) |
| Rücklagen- oder Sparkonto | Überträge zu und von eigenen Konten bekommen „Geldtransit“ als Vorschlag; im Einzelunternehmen zählt sein Stand für die [Steuer-Rücklage](liquiditaet.md#steuer-rücklage) |
| Kreditkarte | eigenes Konto im Kontenrahmen statt der Bank ([Kreditkarte](#kreditkarte)) |
| Privatkonto | Geschäftsvorfälle dort bucht Haben gegen Entnahme bzw. Einlage ([Privates Konto](#privates-konto-geschäftsvorfälle-gegen-entnahme-und-einlage)); Überweisungen deiner anderen Konten dorthin oder von dort bekommen „Privat“ als Vorschlag. Umsätze importierst du nur, wenn du sie buchen willst, denn ungebuchte stehen unter „offen“, bis du sie [kennzeichnest](#privates-konto-umsätze-ohne-buchungsart). |

Auf einem Privatkonto bietet der Abgleich Kontoführung und Bankgebühren, Zinserträge, Privat, Spende, Geldtransit und Überzahlung nicht an. Gebühren und Zinsen eines privaten Kontos sind privat: kein Betriebsaufwand (§ 12 Nr. 1 EStG) und keine Betriebseinnahme (§ 20 EStG); „Privat“ und „Spende“ buchten privat gegen privat, Geldtransit wäre Entnahme gegen Entnahme, und auf ein privates Konto zahlt kein Kunde. Die Auszahlung eines Zahlungsdienstleisters bucht Haben auch auf einem Privatkonto, als Privatentnahme gegen den Geldtransit ([Zahlungsdienstleister](bank-zahlungsdienstleister.md#auszahlungen)).

Das Konto eines Zahlungsdienstleisters ist entweder Zahlungsdienstleister oder Privatkonto. Auf dem privaten buchst du auch Gebühren zu betrieblichen Zahlungen ([Privat genutztes Konto](bank-zahlungsdienstleister.md#privat-genutztes-konto)).

Welche IBAN auf Rechnungen steht, bestimmen die Firmendaten oder ein [weiteres Zahlungskonto](rechnungen-zahlung.md#zahlungskonto).

### Sachkonto

Ohne eigene Wahl bucht Haben alle Bankkonten außer den privaten und den [Kreditkarten](#kreditkarte) auf die Bank (SKR03 1200, SKR04 1800).

- **Eigenes Sachkonto:** Führst du je Bankkonto ein eigenes, etwa wie deine Steuerberatung, wählst du im Feld **Sachkonto** beim Anlegen (**Konto ohne Abruf anlegen**) oder unter **Name und Zweck** eins der weiteren Bankkonten: SKR03 1201 bis 1288, SKR04 1801 bis 1888 (DATEV-Kontenrahmen [SKR03](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11174%20SKR03%20BilrUg.pdf#page=6) und [SKR04](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11175%20SKR04%20BilrUg.pdf#page=6): Bank, weitere Bankkonten; 1289 bzw. 1889 hält DATEV für eine eigene Funktion frei). Jedes gehört zu höchstens einem Konto; die Auswahl bietet nur freie an.
- **Ändern** lässt sich das Sachkonto nur, solange kein Umsatz des Kontos zugeordnet ist und es keinen Anfangsbestand hat, weder aus einem [Umzug](sevdesk.md#anfangsbestand-der-bankkonten) noch [von Hand](bank-von-hand.md#anfangsbestand). Danach ist das Feld gesperrt; Haben bucht nichts um. Ein gebuchtes Konto mit eigenem Sachkonto lässt sich auch nicht mehr auf den Zweck „Privatkonto“ stellen.
- **Privates Konto:** Es hat kein Sachkonto.

### Kreditkarte

Eine Firmenkreditkarte, deren Umsätze gesammelt vom Girokonto abgebucht werden, legst du mit **Konto ohne Abruf anlegen** und dem Zweck **Kreditkarte** an. Eine IBAN braucht sie nicht; du kannst sie beim Anlegen oder einmal später unter [Name und Zweck](#name-und-zweck) eintragen. Die letzten vier Ziffern sind freiwillig, die ganze Kartennummer speichert Haben nicht. Die Umsätze kommen per [Datei](#so-gehst-du-vor) oder [von Hand](bank-von-hand.md).

Jede Karte bekommt ein eigenes Verrechnungskonto (SKR03 1361 bis 1369, SKR04 1461 bis 1469, gemeinsam mit den Zahlungsdienstleistern). Für höchstens eine Karte kannst du stattdessen die **Kreditkartenabrechnung** wählen, SKR03 1730 bzw. SKR04 3610 (DATEV-Kontenrahmen [SKR03](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11174%20SKR03%20BilrUg.pdf#page=10) und [SKR04](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11175%20SKR04%20BilrUg.pdf#page=12)). Ob ein Konto eine Kreditkarte ist und worauf sie bucht, änderst du nur, solange kein Umsatz zugeordnet ist und es keinen Anfangsbestand hat; eine Karte ohne IBAN bleibt immer eine Kreditkarte. Solange eine Karte darauf bucht, lehnt die [freie Buchung](buchhaltung.md#manuelle-und-freie-buchungen) das Konto ab, außer in der Eröffnung.

- **Ausgabe mit der Karte:** wie jeder Umsatz zuordnen. In der EÜR zählt sie mit dem Buchungstag des Kartenumsatzes, nie mit dem Tag der Abbuchung vom Bankkonto ([§ 11 Abs. 2 Satz 1 EStG](https://www.gesetze-im-internet.de/estg/__11.html)).
- **Tag des Einkaufs:** Nennt der Export neben der Buchung den Tag des Einkaufs (`TxDt`, „Belegdatum“), wähle ihn in der [Spaltenzuordnung](bank-spaltenzuordnung.md) als **Buchungstag**, und zwar beim ersten Import: Wechselst du später, kommen schon importierte Umsätze [ein zweites Mal](bank-spaltenzuordnung.md#nach-dem-import). Der [easybank-Import](#easybank-kreditkarte-excel) nimmt das Belegdatum von selbst. Nennt der Export nur den Buchungstag der Karte, zählt ein Einkauf vom Dezember, den die Karte erst im Januar bucht, im neuen Jahr.
- **Warum der Tag des Einkaufs:** Nach dem FG Rheinland-Pfalz (Urteil vom 18.03.2013, 5 K 1875/10) ist eine mit Kreditkarte bezahlte Ausgabe mit der Unterschrift auf dem Belastungsbeleg abgeflossen, nicht erst mit der Belastung des Kontos; zu Zahlungen ohne Unterschrift, etwa online, sagt das Urteil nichts.
- **Sammelabbuchung:** Die Abbuchung vom Bankkonto und der Eingang auf der Karte sind ein [Geldtransit](#vorschläge-ohne-rechnung-und-geldtransit), auch ohne Gegen-IBAN; so zählt die Abbuchung nicht ein zweites Mal. Fehlt der Eingang im Export, erfasst du ihn auf der Karte [von Hand](bank-von-hand.md).
- **Beide Seiten in einem Schritt:** bei gleichem Betrag und höchstens fünf Tagen Abstand. Nennt die Karte etwa „Ausgleich Kreditkarte“ oder „Zahlung/Überweisung erhalten“ und das Bankkonto „Kreditkarte“ oder „Kartenabrechnung“, oder beginnt dort der Name der Gegenseite oder der Verwendungszweck mit „Mastercard Abrechnung“, „Visa Abrechnung“ oder „American Express Abrechnung“ (auch „Amex“), schlägt Haben das Paar am Umsatz unter **Direkt buchen** vor, nicht zum gemeinsamen Bestätigen in der Liste. Sonst wählst du die Gegenbuchung unter **Geldtransit mit eigenem Konto**.
- **Abstand:** Es zählen die Buchungstage beider Umsätze, mit Wochenenden und Feiertagen. Nimmst du auf der Karte den Tag des Einkaufs als Buchungstag, gilt diese Spalte auch für den Eingang aus der Abrechnung. Er steht dann manchmal einen Tag früher als gebucht und damit weiter weg von der Abbuchung.
- **Jede Seite einzeln:** Passen Betrag oder Abstand nicht, buchst du jede Seite unter [**Direkt buchen**](#direkt-buchen) als **Geldtransit (eigenes Konto)**.
- **Bilanz:** Ein Sollsaldo ist eine Forderung, ein Habensaldo eine Verbindlichkeit.

#### easybank-Kreditkarte (Excel)

Den Excel-Export `Umsätze.xlsx` importierst du mit **Datei importieren** an der Kreditkarte; ein Konto legt Haben aus ihm nicht an. Eine Karte ohne IBAN übernimmt beim ersten Import die IBAN aus der Datei und sagt das; danach lässt sie sich nicht mehr ändern. Mit ihr erkennt Haben den Einzug auf dem Girokonto als [Geldtransit](#kreditkarte). Trägt die Karte eine andere IBAN oder ein anderes Konto die IBAN aus der Datei, lehnt Haben die Datei ab. Stimmt die Prüfziffer nicht, importiert Haben mit einem Hinweis, die Karte bleibt ohne IBAN und du wählst die Gegenbuchung selbst.

- **Datum:** Als Buchungsdatum und Wertstellung gilt das Belegdatum (erste Spalte „Buchungsdatum“), auch in der EÜR.
- **Vorgemerkt** sind auch Umsätze mit dem Status „noch nicht abgerechnet“.
- **Zeitraum beim Export:** Ende heute, Anfang vor dem ältesten vorgemerkten Umsatz. Die Datei nennt ihn nicht.
- **Kontostand:** Verfügungsrahmen minus Kreditrahmen, ohne die vorgemerkten Umsätze, zum Datum „Stand“. Fehlt eine Vormerkung im Export, stimmt er nicht.
- **Zinsen und Gebühren,** die nicht als Umsatz in der Datei stehen, erfasst du [von Hand](bank-von-hand.md).
- **Guthaben** über den Kreditrahmen hinaus: Ob der Verfügungsrahmen es enthält, ist nicht belegt; prüfe dann den Kontostand.

### Privates Konto: Geschäftsvorfälle gegen Entnahme und Einlage

Geschäftsvorfälle darfst du auf einem Konto mit dem Zweck **privat** buchen. An der Stelle der Bank steht dann:

- ein Eingang als Privatentnahme (SKR03 1800, SKR04 2100, § 4 Abs. 1 Satz 2 EStG),
- ein Ausgang als Privateinlage (SKR03 1890, SKR04 2180, § 4 Abs. 1 Satz 8 EStG),
- in GmbH und UG in beiden Richtungen das Gesellschafter-Verrechnungskonto (SKR03 0730, SKR04 3510), weil § 4 EStG die Buchung dort nicht trägt.

Das gilt für jede Buchungsart, von Voranmeldung und Steuerzahlungen des Betriebs über Rechnung, Beleg und Kategorie bis zu Lohn und Darlehen. Der Vorgang selbst bleibt richtig gebucht, nur das Geld kam nicht über das Geschäftskonto. In der GbR wählst du dazu den [Gesellschafter](gbr-kapitalkonten.md#gesellschafter-wählen).

Ausgenommen sind die Arten, die der Abgleich auf einem privaten Konto nicht anbietet ([Name und Zweck](#name-und-zweck)), und die Steuern des Inhabers ([Steuerzahlungen](bank-steuern-darlehen.md#steuerzahlungen)). Ältere Zuordnungen auf einem privaten Konto bucht Haben nicht um; wer eine umgestellt haben will, hebt sie auf und ordnet neu zu.

### Privates Konto: Umsätze ohne Buchungsart

Für manche Umsätze auf einem privaten Konto gibt es keine Buchungsart, etwa für eine private Einkommensteuer-Erstattung. Einen solchen Umsatz kennzeichnest du rechts mit **Privat, kein Betriebsvorgang**. Gebucht wird nichts, die EÜR bleibt unberührt. Der Umsatz zählt nicht mehr als offener Posten, steht in der Liste nur unter **Alle** mit dem Status „Privat“, und die [Vorprüfung der Voranmeldung](umsatzsteuer.md#vorprüfung) mahnt ihn nicht an. **Kennzeichnung aufheben** macht ihn wieder offen.

Kennzeichnen lässt sich nur ein ganz offener Umsatz. Zuordnen, Direkt buchen, Aufteilen und Verrechnen gehen erst nach dem Aufheben. Die Kennzeichnung wirkt nur, solange das Konto privat ist: Änderst du den Zweck, zählt der Umsatz wieder als offen.

### Fremdes Konto ausschließen

Gibt ein Bankzugang auch das Konto einer zweiten Firma frei, lässt du es beim Verbinden weg. Ist es schon angelegt, oder ist ein Konto versehentlich entstanden, auch bei einem Zahlungsdienstleister, schließt du es aus, denn importierte Umsätze lassen sich nicht löschen: unter **Verbindungen** an seiner Zeile **⋯ › Konto ausschließen …**. Ebenso ersetzt du eine Kreditkarte nach einem [Import mit falschem Vorzeichen](bank-spaltenzuordnung.md#mit-falschem-vorzeichen-importiert).

Das geht nur, **solange kein Umsatz des Kontos zugeordnet, verrechnet oder ausgebucht ist und es keinen [Kontoauszug](bank-kontoauszuege.md) im Entwurf oder festgeschrieben und nicht storniert hat**. Hast du schon gebucht, hebst du zuerst alle Zuordnungen, Verrechnungen und Ausbuchungen auf. Ein Konto mit einem [Storno eines Umsatzes von Hand](bank-von-hand.md#stornieren) lässt sich nicht ausschließen, denn dessen Verrechnung bleibt. Ruft Haben die Umsätze eines Zahlungsdienstleisters oder Stores über eine Verbindung ab, entfernst du diese zuerst (außer bei Amazon).

Ein ausgeschlossenes Konto:

- steht nicht mehr unter den Kacheln und fehlt in Bankabgleich, Vorschlägen, Übersicht, Überweisungen und Lastschriften, in der Vorprüfung der Voranmeldung und in der Jahresauswahl der Auswertungen;
- fehlt in den Bankdateien (`bank/`) und Stammdaten des [Jahresarchivs](exporte.md#jahresexport), außer ein Umsatz war schon einmal zugeordnet, verrechnet oder ausgebucht: Dann bleiben Konto, Umsätze und Importe darin, auch wenn alles aufgehoben ist. Die im Archivjahr protokollierten Änderungen am Konto bleiben in jedem Fall mit dem Kontonamen und, falls vorhanden, der IBAN in `protokoll/audit.csv`;
- wird beim automatischen Abruf übersprungen; die Verbindung selbst läuft für die anderen Konten weiter;
- nimmt keinen Import an.

Gelöscht wird nichts, und der Schritt steht im [Änderungsprotokoll](buchhaltung.md#änderungsprotokoll). Unter **Ausgeschlossene Konten** am Ende der Seite **Verbindungen** nimmst du ein Konto mit **… wieder aufnehmen** zurück; dann ist alles wie vorher da.

### Konto stilllegen

Ist ein Geschäftskonto bei der Bank aufgelöst, etwa nach einem Bankwechsel, legst du es still: unter **Einstellungen › Bank** an seiner Zeile **⋯ › Konto stilllegen …**, mit dem letzten Tag des Kontos. Das gilt auch für das Konto eines Zahlungsdienstleisters.

Das geht, **sobald kein Umsatz des Kontos mehr offen ist**. Der letzte Tag liegt frühestens am Tag des letzten Umsatzes und nicht in der Zukunft.

Ein stillgelegtes Konto:

- behält alle Umsätze in Umsatzliste, Journal, Auswertungen, Jahresauswahl und [Jahresarchiv](exporte.md#jahresexport); unter **Bank** bleibt seine Kachel wählbar, und der Seitenkopf nennt „Stillgelegt seit …“;
- steht unter **Einstellungen › Bank** nicht mehr bei den laufenden Konten und zeigt keinen Status wie „Veraltet“ oder „Abgelaufen“; hat seine Verbindung kein laufendes Konto mehr, bleibt sie dort als Zeile „… · Konto stillgelegt“ zum Trennen stehen;
- wird bei jedem Abruf übersprungen, auch bei „Jetzt abrufen“ und „Alle abrufen“; die Verbindung selbst läuft für die anderen Konten weiter. Eine neue [Verbindung eines Zahlungsdienstleisters](bank-zahlungsdienstleister.md) nimmt es nicht als Konto;
- nimmt eine Datei noch an, etwa den letzten Kontoauszug: Umsätze bis zum letzten Tag importiert Haben, spätere lässt es aus und nennt sie in der Meldung. Von Hand trägst du ebenfalls nur Umsätze bis zum letzten Tag ein;
- lehnt die Lieferung einer [externen Quelle](#externe-quelle) ab, sobald sie Umsätze nach dem letzten Tag enthält; schon abgerufene Berichte eines Stores nach dem letzten Tag übernimmt Haben nicht;
- fehlt als Auftraggeber- und Gläubigerkonto bei Überweisungen und Lastschriften und im Start der [Liquiditätsvorschau](liquiditaet.md);
- gilt in der [BWA](bwa.md) nicht mehr als Konto, dessen Umsätze fehlen, auch nicht für Zeiträume vor dem letzten Tag: Importiere den letzten Kontoauszug, bevor du stilllegst.

Gelöscht und umgebucht wird nichts: Einen Restsaldo buchst du als Geldtransit auf das neue Konto, bevor du stilllegst. Der Schritt steht im [Änderungsprotokoll](buchhaltung.md#änderungsprotokoll). Unter **Stillgelegte Konten** am Ende der Verbindungen nimmst du ein Konto mit **… wieder aufnehmen** zurück; dann laufen Abruf und Status wie vorher.

Gehört ein Konto gar nicht zu dieser Firma, [schließt du es aus](#fremdes-konto-ausschließen); dann verschwinden auch seine Umsätze aus den Ansichten. Ein schon stillgelegtes Konto nimmst du dafür zuerst unter **Stillgelegte Konten** mit **… wieder aufnehmen** zurück.

## Kontoauszüge als Datei

Den Kontoauszug selbst, etwa als PDF, lädst du zu seinen Umsätzen hoch und schreibst ihn fest: [Kontoauszüge als Datei](bank-kontoauszuege.md).

## Umsätze von Hand eintragen

Ohne Abruf und ohne Datei trägst du die Umsätze vom Kontoauszug selbst ein, auch bei einem Zahlungsdienstleister, mit Fundstelle und Storno statt Änderung: [Umsätze von Hand eintragen](bank-von-hand.md).

## Was beim Import passiert

### Dubletten

Gleiche Umsätze (Buchungsdatum, Betrag, IBAN der Gegenseite und Verwendungszweck) überspringt Haben. Du kannst also überlappende Zeiträume oder dieselbe Datei noch einmal importieren. Zwei echte, gleiche Buchungen in einer Datei bleiben beide. Beim Abruf erkennt Haben Umsätze zuerst an der Kennung der Bank, bei FinTS nur an diesen vier Angaben.

> [!WARNING]
> Die Gegen-IBAN gehört zum Vergleich. Hast du einen Zeitraum über eine [Spaltenzuordnung](bank-spaltenzuordnung.md) ohne IBAN-Spalte importiert, importiere ihn nicht noch einmal im Format der Bank (etwa Consorsbank, Deutsche Bank, Volks- und Raiffeisenbank), sonst kommen Umsätze mit Gegen-IBAN doppelt. Ebenso CAMT.053 von Vivid Business, die du bis Version 0.11.0 importiert hast: Damals blieb die Gegenpartei leer.

Ähnliche Umsätze ohne belastbare Bankreferenz, die getrennt abgerufen wurden, zeigt Haben als **Mögliche Dublette**; in den Umsatzdetails stehen beide Texte, und Vorschläge lassen den Verdacht aus. Nennt ein FinTS-Abruf einen Umsatz aus einem früheren FinTS-Abruf jetzt einen Tag später, steht der Verdacht am alten, damit der richtige Tag bleibt; ist der alte schon zugeordnet und liegen beide Tage im selben Monat, steht er am neuen.

- **Ist eine Dublette** nimmt den Umsatz aus den offenen Beträgen und aus dem berechneten Guthaben eines Zahlungsdienstleisters. Hat er schon eine Zuordnung, Verrechnung oder Ausbuchung, hebe sie zuerst auf.
- **Keine Dublette** kennzeichnet die Zahlung als eigenständig.
- **Entscheidung zurücknehmen** hebt die Entscheidung auf. Der Umsatz bleibt erhalten; das Änderungsprotokoll hält alles fest.

Ohne automatischen Verdacht wählst du im offenen Umsatz am Pfeil neben dem Hauptknopf **Als Dublette markieren**, suchst den vollständig offenen Originalumsatz desselben Kontos, prüfst beide mit **Auswahl prüfen** und bestätigst mit **Als Dublette markieren**.

### Datei und Abruf mischen

Abruf und Datei schreiben denselben Umsatz oft verschieden, dann erkennt Haben ihn nicht als Dublette. Ein Konto bekommt seine Umsätze deshalb ab einem Tag aus einer Quelle; wer wechselt, beginnt am Tag nach dem letzten vorhandenen Umsatz.

- **Nach einem Dateiimport** beginnt der [Abruf](#welche-umsätze-abgerufen-werden) von selbst am Tag nach dem letzten Umsatz, auch wenn der im Vorjahr liegt. Ein selbst eingetragener Tag unter **Umsätze abrufen ab** gilt nur, wenn die Datei nicht bis dahin reicht.
- **Datei nach einem Abruf:** Der nächste Abruf beginnt erst nach der Datei, wenn sie ohne Lücke an den Stand des letzten Abrufs anschließt oder ihn überdeckt, auch über mehrere Dateien hinweg. Beginnt sie später, holt der Abruf die Tage dazwischen, bei Bankabruf, FinTS und Vivid.
    - **Bankabruf und Vivid:** Einen Umsatz, den die Datei am selben Tag mit demselben Betrag schon hat, legt Haben nicht noch einmal an und vermerkt das im Importprotokoll.
    - **FinTS:** Haben erkennt ihn nur als Dublette, wenn auch Gegen-IBAN und Verwendungszweck übereinstimmen; sonst markierst du ihn im offenen Umsatz über **Als Dublette markieren** ([Dubletten](#dubletten)).
- **Stichtag:** Mit dem ersten Abruf merkt sich Haben, ab welchem Tag die Bank liefert. **Automatischer Abruf** zeigt ihn hinter dem Konto („Bankabruf seit …“, mit „davor Dateien oder FinTS“). Abgerufene Umsätze davor übernimmt Haben nicht und nennt sie im Importprotokoll; fehlt einer in deiner Datei, exportiere diesen Tag neu und importiere ihn.
- **Datei nach dem Stichtag:** Aus einer Datei übernimmt Haben nur Buchungen vor dem Stichtag; die Meldung nennt die ausgelassenen. Gibt es ab dem Stichtag eine echte Lücke, exportiere nur den fehlenden Zeitraum, importiere ihn und wähle in der Meldung **Trotzdem übernehmen**. Diese Ausnahme kann doppelte Umsätze bringen.

Kommen in einen Zeitraum, der schon Umsätze aus einem anderen Format oder dem Abruf hat, neue dazu, meldet Haben Quelle, Zeitraum und Anzahl.

### Saldenprüfung

Haben vergleicht den Anfangssaldo der neuen Datei mit dem Endsaldo des vorigen Imports desselben Kontos. Passen sie nicht zusammen, meldet Haben eine Lücke mit Differenz, etwa: „Lücke: Anfangssaldo … passt nicht zum Endsaldo … des vorigen Imports. … vermutlich fehlen Umsätze dazwischen.“ Reicht der vorige Import über den Anfang der neuen Datei hinaus, kommt ein Hinweis auf die Überschneidung. Importiert wird trotzdem. Welche Formate Salden haben, steht in der [Formattabelle](#unterstützte-formate).

### Unveränderlichkeit

Importe, Umsätze, auch [von Hand eingetragene](bank-von-hand.md) mit ihren Fundstellen, Zuordnungen und [Verrechnungen](#gegenläufige-umsätze-verrechnen) lassen sich nur ergänzen, nicht ändern oder löschen. Ein Fehler wird nicht überschrieben, sondern mit einer Gegenzeile aufgehoben (siehe [Zuordnung aufheben](#zuordnung-aufheben)).

## Umsatzliste

Ab zwei Konten zeigt die erste Kachel, **Alle Konten**, die Umsätze aller Konten in einer Liste, hinter dem Verwendungszweck mit dem Namen des Kontos. Dorthin führt auch **Alle anzeigen** bei den Bankumsätzen der [Schnellsuche](suche.md).

Über der Liste stehen Suche, Filter und Zeitraum:

- **Suchfeld:** findet dieselben Umsätze wie die [Schnellsuche](suche.md#was-sie-findet), dazu Beträge: `19.9` findet 19,90 €.
- **Filter:** Der Knopf nennt, was gilt, und die Zahl der Treffer („Offen · 9“). **Offen**, **Zugeordnet** (auch verrechnete), **Mit Vorschlag** und **Alle** schränken nach Status ein. Dazu zeigen **Zugänge** und **Abgänge** nur positive bzw. negative Beträge, **Duplikatsverdacht** nur Umsätze mit offenem [Dublettenverdacht](#dubletten), **Ohne Auszug** nur Umsätze, die auf keinem [Kontoauszug](bank-kontoauszuege.md) stehen; ein zweiter Klick hebt sie auf.
- **Kalender** grenzt nach Buchungsdatum ein, wie bei den [Belegen](belege.md#liste-und-status).

[Vorgemerkte Umsätze](#welche-umsätze-abgerufen-werden) stehen unabhängig von der Sortierung oben. Sie zählen nicht in der Zahl am Filter, und die Schnellsuche findet sie nicht.

Es stehen höchstens 500 Treffer da; die Zahl am Filter nennt alle. Passt nichts, führt **Filter zurücksetzen** zurück zu **Offen**.

Wählst du einen anderen Umsatz, lädt Haben nur dessen Details; die Liste bleibt stehen. Bis sie da sind, steht rechts noch der vorige Umsatz; ändern lässt er sich solange nicht. Liste und Details lädt die Seite nach jeder Änderung auf ihr neu (Zuordnung, Aufheben, Verrechnen, Dublette), nach **Jetzt abrufen** und nach einem Import. Umsätze aus dem täglichen Hintergrundabruf erscheinen beim nächsten Laden der Liste, etwa wenn du den Filter oder die Sortierung änderst.

**Nächsten offenen** im gewählten Umsatz (am Pfeil neben dem Hauptknopf, bei einem erledigten Umsatz als eigener Knopf) wählt den nächsten offenen Umsatz. Gerade getippter Suchtext, der noch nicht in der Adresse steht, wird dabei verworfen. Ist alles zugeordnet, steht über der Liste „Alles zugeordnet.“ mit den Links **Belege prüfen** und **Voranmeldung prüfen**.

Die Spaltenköpfe sortieren die Liste; ohne Auswahl steht der neueste Umsatz oben, nach Status zuerst, was zu tun ist.

| Hinweis | Bedeutung |
| --- | --- |
| Vorschlag | Es gibt einen passenden offenen Posten; darunter Rechnung oder Voranmeldung mit Nummer, bei einem Beleg der Lieferant. Bei einem [bestätigbaren Vorschlag](#vorschläge-bestätigen) steht statt des Worts „Vorschlag“ gleich da, was gebucht würde („Rechnung 2026-003“). |
| Teilweise | Ein Teil des Umsatzes ist zugeordnet; darunter, wie viel noch offen ist. |
| Beleg fehlt | Ausgabe ohne Zuordnung und ohne Vorschlag. |
| Offen | Eingang ohne Zuordnung und ohne Vorschlag. |
| Zugeordnet | Der ganze Betrag ist zugeordnet. |
| Vorgemerkt | Von der Bank angekündigt, noch nicht gebucht: nur zur Ansicht, nichts zu tun. |
| Verrechnet | Mit einem gegenläufigen Umsatz verrechnet, ohne Buchung (siehe [Gegenläufige Umsätze verrechnen](#gegenläufige-umsätze-verrechnen)). |
| Privat | Auf einem privaten Konto als kein Betriebsvorgang gekennzeichnet (siehe [Umsätze ohne Buchungsart](#privates-konto-umsätze-ohne-buchungsart)). |

### Vorschläge bestätigen

Bei Umsätzen mit bestätigbarem Vorschlag nennt die Spalte Status, was gebucht würde („Rechnung R-2026-001“, „Erlöse 19 %“). Einen einzelnen bestätigst du direkt in der Liste: Klicke auf den Haken am Ende der Zeile, oder drücke **Enter**, wenn der Umsatz gewählt ist und seine Zeile den Fokus hat. Auf einer anderen Zeile wählt **Enter** den Umsatz erst aus, auch auf der, die Haben beim Öffnen vorauswählt. Danach steht der Fokus auf dem nächsten Umsatz mit Vorschlag, nach dem letzten auf der Meldung.

Mehrere bestätigst du in einem Schritt:

1. Markiere die Umsätze mit dem Markierfeld vor der Zeile; die Leertaste markiert den Umsatz mit dem Fokus. Das Markierfeld im Spaltenkopf setzt alle Haken, höchstens 200 auf einmal.
2. Klicke auf **… bestätigen** (etwa **3 bestätigen**), das dann statt der Spaltenköpfe dasteht. Haben bucht alle markierten Umsätze so, als hättest du jeden einzeln gebucht, und zwar alle oder keinen; geht bei einem etwas schief, nennt die Meldung ihn.

Ist ein Teil des Umsatzes schon zugeordnet, bucht das Bestätigen nur den Rest; die Zeile nennt ihn („noch 40,00 € offen“).

Umsätze ohne bestätigbaren Vorschlag haben weder Markierfeld noch Haken. Was an ihnen noch offen ist, buchst du in der Detailansicht ([Zuordnen](#zuordnen)); dort wählst du Beleg oder Kategorie selbst.

Bestätigen lässt sich ein Vorschlag nur, wenn er ohne Rückfrage buchbar ist:

- eine Rechnung oder ein Beleg mit genau dem offenen Betrag des Umsatzes, ohne Skonto und ohne Kursdifferenz;
- eine Rechnung mit ihren offenen Korrekturen („Rechnung minus Korrektur“), gebucht als Aufteilung, ohne Skonto;
- eine Buchung auf eine Kategorie nach früheren Zuordnungen;
- die einfachen Arten ohne weitere Angaben: Privat, Spende, Gebühren, Mahnerlöse, gezahlte Mahngebühren und Verzugszinsen, Zinserträge;
- bei eingeschalteten [Sphären](buchhaltung.md#sphären) eine Direktbuchung von Aufwand oder Ertrag nur mit eindeutiger KOST1 mit Sphäre. Der Vorschlag zeigt die bisher für diese Gegenseite gewählte KOST1 oder die Vorbelegung des Kontos. Kommen für diesen Vorschlag mehrere aktive KOST1 mit Sphäre infrage, buchst du den Umsatz einzeln;
- auf einem Zahlungsdienstleister-Konto ein ganz offener Zahlungseingang, der genau zum offenen Betrag passt und einen weiteren Hinweis hat, etwa die Bestellnummer; die Gebühr bleibt offen ([Zahlungsdienstleister](bank-zahlungsdienstleister.md));
- ein Geldtransit zwischen zwei eigenen Bankkonten, wenn es genau eine Gegenbuchung gibt ([sammelweise](#geldtransit-sammelweise)), und einer zum PayPal-Konto, wenn beide Seiten [dieselbe Referenz](bank-zahlungsdienstleister.md#abgleich-über-die-referenz) nennen.

Steuerzahlungen, Darlehen, Voranmeldungen und Aufladungen buchst du einzeln in der Detailansicht.

#### Geldtransit sammelweise

„Geldtransit mit …“ steht als Vorschlag in der Zeile, wenn ihre Gegen-IBAN ein anderes eigenes Konto nennt und dort genau ein Umsatz mit umgekehrtem Betrag steht, ganz offen und höchstens fünf Tage entfernt. Nennt die Gegenbuchung ein anderes Konto, gilt sie nicht. Beim PayPal-Konto entscheidet statt IBAN und Tagen die gemeinsame Referenz. Bestätigen bucht immer beide Umsätze, auch wenn du nur einen markiert hast; sind beide markiert, wird das Paar einmal gebucht, und die Meldung zählt die gebuchten Umsätze.

In der Detailansicht bleiben: keine oder mehrere passende Gegenbuchungen (etwa zwei gleich hohe Überträge in denselben Tagen), Privatkonten und Konten von Zahlungsdienstleistern, außer PayPal mit gemeinsamer Referenz.

### Eindeutige Zahlungseingänge automatisch zuordnen

Unter [**Name und Zweck …**](#name-und-zweck) schaltest du an einem Bankkonto **Eindeutige Zahlungseingänge und Rücklastschriften automatisch zuordnen** ein; an einem [Zahlungsdienstleister](bank-zahlungsdienstleister.md#zahlungen-automatisch-zuordnen) heißt der Haken **Eindeutige Zahlungseingänge automatisch zuordnen**. Ohne ihn bucht Haben so nichts von selbst. Am Privatkonto und an der Kreditkarte gibt es ihn nicht, auf einem [stillgelegten Konto](#konto-stilllegen) wirkt er nicht mehr. Haben bestätigt dann nach jedem Abruf oder Import und einmal je Stunde die Vorschläge, bei denen nichts zu entscheiden ist, auf demselben Weg wie [**… bestätigen**](#vorschläge-bestätigen), mit derselben Buchung und denselben Sperren. Dafür muss alles zutreffen:

- ein Zahlungseingang in Euro, noch ganz offen und nie zugeordnet gewesen, nicht von einer [externen Quelle](#externe-quelle) über die REST-API geliefert;
- sein Betrag ist genau der offene Betrag einer festgeschriebenen Ausgangsrechnung in Euro, ohne Skonto, Kursdifferenz, Teilzahlung oder offene Korrektur;
- der Verwendungszweck nennt die ganze Rechnungsnummer oder den Verwendungszweck der Rechnung (ab acht Buchstaben oder Ziffern, an keiner anderen offenen Rechnung), ohne Buchstaben oder Ziffern direkt davor oder danach (`RE-1001` zählt in „Rechnung re 1001“, nicht in „Ware 1001“ oder „RE-10012“), oder der Umsatz trägt die Referenz einer [Lastschrift aus Haben](#lastschriften-aus-haben); IBAN und Name allein reichen nicht, die Bestellnummer nur beim Zahlungsdienstleister;
- nennt der Verwendungszweck nur die Rechnungsnummer, gehört sie dort an mindestens einer Stelle zu nichts anderem („Rechnung 2026-001 zu Angebot AN-2026-001“ zählt):
    - Ein Kürzel oder Wort, das mit Binde- oder Unterstrich davor hängt, steht für eine Rechnung. Für die Rechnung `2026-001` zählt `RE-2026-001`, nicht `AN-2026-001` oder `WC-2026-001`, für die Rechnung `1001` auch nicht `AN-2026-1001`.
    - Hat die Nummer keine Buchstaben, steht direkt davor auch sonst kein Wort für etwas anderes: Angebot, Kostenvoranschlag, Auftrag, Auftragsbestätigung, Bestellung, Lieferschein, Vertrag oder Projekt, auch am Ende eines längeren Worts („Rahmenauftrag“, nicht aber Dauer-, Zahlungs- oder Überweisungsauftrag), ebenso Kunde oder Kundennummer, übliche Kürzel wie `AN`, `KVA`, `PO` oder `Kd.` und die englischen Wörter dafür. „Zahlung 2026-001“ zählt, „Angebot 2026-001“ nicht, für die Rechnung `1001` auch nicht „Angebot 2026-1001“;
- kein anderer offener Posten hat denselben Betrag oder ist ebenfalls genannt;
- das Konto hat ihn nicht schon zurückgebucht: kein Abgang über denselben Betrag am selben Tag oder später, bei einer Rückgabe durch die Bank auch über mehr (Entgelt), der die Rechnung nennt oder sich laut Abruf auf diese Zahlung bezieht. Ein Abgang an denselben Zahler zählt auch, solange er nicht zugeordnet ist und keine andere Rechnung nennt;
- sein Buchungstag liegt in keinem schon gemeldeten Zeitraum: keine gesendete oder [vermerkte](umsatzsteuer.md#abgabe-außerhalb-von-haben-vermerken) Voranmeldung für den Monat oder das Quartal, keine gesendete oder [vermerkte](jahreserklaerung.md#abgabe-außerhalb-von-haben-vermerken) Jahreserklärung, kein abgeschlossenes Jahr. Von Hand kannst du dorthin buchen, außer in ein abgeschlossenes Jahr, brauchst dann aber eine [berichtigte Anmeldung](umsatzsteuer.md#berichtigte-anmeldung); ohne Klick bleibt der Umsatz ein Vorschlag, und die [Überwachung](installation-ueberwachung.md) meldet ihn einmal.

Von zwei offenen Zahlungen derselben Rechnung zählt die ältere, auch auf einem anderen Konto; darf nur eine Person sie zuordnen, etwa weil dort der Haken fehlt, bleiben beide Vorschläge. Ging eine der beiden als Erstattung zurück, zählt die erste, nach einer Rücklastschrift keine.

An einem Bankkonto bucht derselbe Haken auch eindeutige [Rücklastschriften](#rücklastschrift-automatisch-zuordnen).

Alles andere bleibt ein Vorschlag für dich, auch Belege, [Dauerbelege](#dauerbelege-noch-zu-prüfen) und Buchungen ohne Rechnung. Eigene Haken gibt es für [Umbuchungen zwischen deinen Konten](#umbuchungen-automatisch-zuordnen) und [PayPal-Gebühren](bank-zahlungsdienstleister.md#paypal-gebühren-automatisch-buchen). Die IBAN des Zahlers hinterlegt Haben dabei nicht am Kontakt: Sonst änderte jeder, der Nummer und Betrag einer Rechnung kennt, die Stammdaten des Kunden.

In der Liste steht unter dem Verwendungszweck **automatisch zugeordnet**, ebenso an der Zuordnung in den Details; im [Änderungsprotokoll](buchhaltung.md#änderungsprotokoll) trägt sie den Akteur `system:bank-zuordnung`, das Ein- und Ausschalten den Namen dessen, der es getan hat. [Aufheben](#zuordnung-aufheben) geht wie bei jeder Zuordnung; einen aufgehobenen Umsatz ordnet Haben nicht noch einmal von selbst zu. Ist die Rechnung damit bezahlt, meldet Haben [`rechnung.bezahlt`](webhooks.md) wie nach einer Zuordnung von Hand.

#### Umbuchungen automatisch zuordnen

Überweist du zwischen deinen Konten, etwa jeden Monat die Umsatzsteuer aufs Steuerkonto, schaltest du unter [**Name und Zweck …**](#name-und-zweck) **Umbuchungen zwischen eigenen Konten automatisch zuordnen** ein. Den Haken haben Geschäfts-, Steuer- und Rücklagenkonto; er wirkt nur, wenn ihn beide Konten haben. Haben bucht dann beide Seiten als [Geldtransit](#vorschläge-ohne-rechnung-und-geldtransit), sobald das Paar eindeutig ist:

- ein Abgang und ein Zugang in Euro über denselben Betrag, höchstens fünf Tage auseinander, beide noch ganz offen und nie zugeordnet gewesen;
- jede Seite nennt die IBAN des anderen Kontos;
- kein anderer Umsatz kommt als Gegenbuchung in Frage: Zwei gleich hohe Umbuchungen in denselben Tagen bleiben Vorschläge;
- keine offene Rechnung und kein offener Beleg passt als [Vorschlag](#vorschläge), etwa weil der Betrag gleich ist oder der Verwendungszweck die Rechnungsnummer nennt;
- kein Umsatz steht unter [Dublettenverdacht](#dubletten), hat einen ungeklärten [Konflikt](#konflikt-klären) aus dem Bankabruf oder stammt von einer [externen Quelle](#externe-quelle) über die REST-API, keiner liegt in einem schon gemeldeten Zeitraum, und keines der beiden Konten ist [stillgelegt](#konto-stilllegen).

Nach dem Einschalten bucht Haben auch ältere offene Paare, auf die das zutrifft. Zeitpunkt, Kennzeichen und Änderungsprotokoll sind wie bei den Zahlungseingängen. [Aufheben](#zuordnung-aufheben) musst du jede Seite einzeln, sonst bleibt auf dem Geldtransitkonto ein Saldo stehen.

## Vorschläge

Für den offenen Teil eines Umsatzes sucht Haben unter den offenen Posten derselben Richtung: für Eingänge festgeschriebene Rechnungen, für Ausgänge gebuchte Belege mit Bezahlung über das Geschäftskonto und Rechnungskorrekturen, dazu abgegebene [Voranmeldungen](#voranmeldung-zahllast-und-erstattung).

Rechts erscheint der beste Treffer als **Vorschlag**, alle Gründe stehen hinter dem Fragezeichen daneben. Vorgeschlagen wird ein Posten, wenn der Betrag stimmt, eine Nummer oder Referenz im Verwendungszweck steht oder mehrere schwächere Gründe zusammenkommen, etwa IBAN und Name. Ein passender Name allein reicht nicht. Die Gründe, wie angezeigt:

- **Betrag stimmt exakt**, auch mit Skonto in der Frist ([Skonto auf eigene Rechnungen](#skonto-auf-eigene-rechnungen)) oder mit einer offenen Korrektur der Rechnung;
- **Betrag passt bis auf eine Kursdifferenz**, nur bei Fremdwährung ([Kursdifferenz](#kursdifferenz-bei-fremdwährung));
- **Rechnungsnummer im Verwendungszweck**, ohne Leer- und Trennzeichen gesucht: `2026-034` findet auch `2026034`; ebenso die Nummer einer Korrektur;
- **Verwendungszweck der Rechnung**, bei einer [Rechnung aus einem Fremdsystem](rechnungen.md#rechnungen-aus-einem-fremdsystem) mit eigenem Verwendungszweck (BT-83), etwa „Kd 4711 Best 2026-1042“; nicht, wenn mehrere offene Rechnungen denselben nennen;
- **Bestellnummer im Verwendungszweck**: Zahlungsdienstleister wie Etsy nennen die Bestellnummer der Plattform (`Payment for Order #1234567890`). Sie zählt, wenn sie als externe Referenz, Bestellnummer des Kunden oder Auftragsnummer an der Rechnung steht, und nur bei exaktem Betrag, denn Gebühren nennen dieselbe Nummer;
- **Überweisung aus Haben**, nur bei Belegen ([unten](#überweisungen-aus-haben));
- **IBAN bekannt vom Kontakt** bzw. **IBAN des Lieferanten**. Eine IBAN aus einer E-Rechnung zählt erst, wenn du sie am Beleg bestätigt hast: Eine ausgetauschte Bankverbindung soll nicht vertrauenswürdig aussehen ([Abweichende IBAN in der E-Rechnung](belege-bezahlen.md#abweichende-iban-in-der-e-rechnung));
- **Name passt**: gemeinsame Wörter ab drei Buchstaben, ohne Rechtsformen wie GmbH;
- **Auf das Konto der Rechnung**, wenn die Rechnung auf ein [weiteres Zahlungskonto](rechnungen-zahlung.md#zahlungskonto) lautet;
- **Datum passt (± 5 Tage)**, nur bei Belegen;
- **Teilbetrag des offenen Betrags**.

Bei Gleichstand gewinnt unter Belegen der, dessen Datum oder Fälligkeit näher am Buchungstag liegt, bei gleichem Abstand der, der nicht nach der Zahlung datiert, danach der ältere. Belege stehen vor Rechnungen, Rechnungskorrekturen und Voranmeldungen; unter diesen gewinnt der ältere Posten.

Ein Posten, dessen offenen Betrag ein Umsatz genau trifft, ohne Skonto und Korrektur, steht nur bei diesem Umsatz als Vorschlag. Hast du zweimal 13,50 € mit der Karte gezahlt, bekommt so jede Zahlung ihren eigenen Beleg. Gibt es nur einen Beleg, zeigt die andere Zahlung ihren nächsten Treffer, eine [Buchung ohne Rechnung](#vorschläge-ohne-rechnung-und-geldtransit) oder keinen Vorschlag. Von Hand kannst du den Posten trotzdem wählen.

Den Posten bekommt der Umsatz mit den besseren Gründen, bei Gleichstand der mit dem näheren Belegdatum, danach der ältere. Bei Rechnungen steht bei Gleichstand eine Zahlung vor dem Rechnungsdatum hinter jeder späteren. Passen mehrere Belege, vom Datum abgesehen, gleich gut zu mehreren Umsätzen, bekommt der ältere Umsatz den älteren Beleg, außer die Zahlungen lägen dadurch zusammen weiter von ihren Belegen entfernt.

Haben vergleicht dafür alle offenen Umsätze, auch auf anderen Konten und außerhalb des Filters. Ein Bankumsatz, der mit dem PayPal-Konto [dieselbe Referenz](bank-zahlungsdienstleister.md#abgleich-über-die-referenz) nennt, zählt nicht mit: Er ist Geldtransit, der Posten bleibt für die Zahlung im PayPal-Konto. Nennt ein Umsatz die Nummer oder Referenz, geht er vor und behält seinen Vorschlag, auch wenn ein zweiter dieselbe nennt. Eine Teilzahlung und eine Zahlung mit Skonto oder Kursdifferenz behalten ihn, wenn ihre Gründe besser sind. Passt zu einem Umsatz ein solcher Posten besser als ein genauer, steht er vorn, und der genaue bleibt für andere frei.

### Voranmeldung: Zahllast und Erstattung

Jede gesendete oder [vermerkte](umsatzsteuer.md#abgabe-außerhalb-von-haben-vermerken) Voranmeldung ist ein offener Posten, die Zahllast als Ausgang, ein Überschuss als Eingang ([Zahlung an das Finanzamt](umsatzsteuer.md#zahlung-an-das-finanzamt)), bei einer [außerhalb von Haben bezahlten Anmeldung](umsatzsteuer.md#schon-außerhalb-von-haben-bezahlt) erst ab der ersten zugeordneten Zahlung mit Bezug. Vorgeschlagen wird sie nur, wenn die Gegenpartei das Finanzamt ist (Finanzamt, Finanzkasse, Landeshauptkasse …) oder der Verwendungszweck die Umsatzsteuer nennt, und nie, wenn er eine andere Steuer oder die Sondervorauszahlung nennt. Gründe:

- **Betrag stimmt exakt**;
- **Zahllast und … Säumniszuschlag** (§ 240 AO): Der Umsatz ist um genau den Säumniszuschlag höher; zugeordnet wird nur die Zahllast;
- **Zeitraum im Verwendungszweck** („USt 10/26“, „10.2026“, „Okt. 2026“, „Q3/26“, „III/26“; ein Datum zählt nicht); er unterscheidet zwei Zeiträume mit gleicher Zahllast;
- **Finanzamt als Gegenpartei**;
- **Teilbetrag des offenen Betrags**.

Gebucht wird wie „Umsatzsteuer-Voranmeldung (Zahlung oder Erstattung)“ (SKR03 1780, SKR04 3820), mit dem Bezug auf die Voranmeldung. In der EÜR zählt die Zahlung am Buchungstag, außer um den Jahreswechsel ([Vorauszahlung um den Jahreswechsel](auswertungen.md#umsatzsteuer-vorauszahlung-um-den-jahreswechsel)). Auf einem Konto mit dem Zweck **privat** bucht Haben gegen Entnahme bzw. Einlage ([Privates Konto](#privates-konto-geschäftsvorfälle-gegen-entnahme-und-einlage)).

### Dauerbelege: noch zu prüfen

Belege aus einem [Dauerbeleg](belege.md#dauerbelege) (Miete, Versicherung, Leasing) entstehen ungebucht mit dem Status „Zu prüfen“. Passt ihr Betrag genau zu einem Ausgang, zeigt Haben sie als Vorschlag **Dauerbeleg**:

- **Buchen und zuordnen** bucht den Beleg wie **Buchen** auf der Belegseite und ordnet ihm in einem Schritt den Umsatz zu. Fehlt dem Beleg etwas, steht der Grund im Feld, und nichts ist gebucht. Bei § 13b oder innergemeinschaftlichem Erwerb steht dort **Beleg prüfen**; dann buchst du auf der Belegseite.
- Die Belegnummer öffnet den Beleg; nach dem Buchen erscheint er hier als gewöhnlicher Vorschlag.

Haben bucht einen Dauerbeleg nie von selbst, auch nicht bei einem eindeutigen Treffer.

#### Anders abgebucht als im Dauerbeleg

Werden statt 49,00 € auf einmal 59,00 € abgebucht, steht am Umsatz „Dauerbeleg Software: 59,00 € statt 49,00 €“, solange der Umsatz noch ganz offen ist. Auf der [Übersicht](einrichtung.md#die-übersicht) steht dafür eine Aufgabe unter **Zu erledigen**, außer der Umsatz ist als [privat gekennzeichnet](#privates-konto-umsätze-ohne-buchungsart) oder sein Konto ist [ausgeschlossen](#fremdes-konto-ausschließen).

- **Beleg prüfen** öffnet den angelegten Beleg. Trägst du dort den neuen Betrag ein und speicherst, schlägt Haben ihn zum Buchen und Zuordnen vor; bei § 13b oder innergemeinschaftlichem Erwerb buchst du auf der Belegseite.
- **Ab jetzt 59,00 €** öffnet den Dauerbeleg mit dem neuen Betrag im Formular. Er gilt erst, wenn du speicherst, und nur für künftige Belege. Bei mehreren Positionen trägst du die neuen Beträge selbst ein. Der Knopf fehlt, wenn der Dauerbeleg beendet ist oder den Betrag schon trägt und wenn der Beleg auf § 13b oder innergemeinschaftlichen Erwerb umgestellt ist.

Haben ändert, bucht und ordnet dabei nichts von selbst zu. Zum neuen Preis gehört in der Regel eine neue Rechnung.

Der Hinweis erscheint nur, wenn alles davon zutrifft:

- Der Ausgang geht an die IBAN, die am [Kontakt](kontakte.md) des Lieferanten steht.
- Der Betrag weicht um höchstens die Hälfte vom Betrag des Belegs ab, bei 49,00 € also von 24,50 € bis 73,50 €.
- Zwischen Buchungstag und Datum des Belegs liegen höchstens zehn Tage.
- Der Beleg ist in Euro, noch nicht gebucht und wird über das Geschäftskonto bezahlt.
- Kein anderer ungebuchter Beleg aus einem Dauerbeleg dieses Lieferanten passt genau zum Betrag. Belege, deren Datum mehr als zehn Tage nach der Buchung liegt, zählen dabei nicht.
- Der Umsatz steht nicht unter Verdacht, doppelt importiert zu sein.

Passen mehrere Dauerbelege desselben Lieferanten, nennt Haben alle, bis einer angepasst ist, und wählt keinen aus. Ist der Dauerbeleg angepasst, verschwindet die Aufgabe, und am Umsatz bleibt der alte Beleg zu prüfen.

### Regelmäßige Abbuchung: Dauerbeleg vorschlagen

Bucht dieselbe Gegenpartei im gleichen Abstand denselben Betrag ab, etwa ein Abo oder eine Versicherung, steht am Umsatz **Regelmäßige Abbuchung** mit dem Intervall und dem Tag, um den die nächste zu erwarten ist. Alle Vorschläge zusammen stehen unter [Auswertungen › Verträge](auswertungen.md#verträge).

- **Als Dauerbeleg anlegen** öffnet das Formular ausgefüllt mit Lieferant, Betrag, Intervall, nächstem Termin und der Kategorie des letzten zugeordneten Belegs, ohne Beleg der letzten Buchung auf eine Kategorie. Umsatzsteuer übernimmt es nur von einem Beleg über genau diesen Betrag. Du lädst den Vertrag oder die Dauerrechnung hoch, prüfst die Angaben und speicherst; vorher legt Haben nichts an und bucht nichts. Der Dauerbeleg beginnt mit der nächsten Abbuchung. Fehlen Belege zu früheren, setz **Erster Beleg am** auf die erste davon.
- **Nicht mehr vorschlagen** gilt für die Gegenpartei, auch bei anderem Betrag, und lässt sich nicht zurücknehmen. Einen [Dauerbeleg](belege.md#dauerbelege) kannst du trotzdem selbst anlegen.

Als regelmäßig gelten Abgänge in Euro mit derselben IBAN, ohne IBAN mit demselben Namen: monatlich oder vierteljährlich ab drei Abbuchungen, jährlich ab zwei. Der Tag darf um bis zu vier Tage schwanken, etwa am Monatsende oder über ein Wochenende. Abbuchungen alle vier Wochen schlägt Haben nicht vor, weil ein Dauerbeleg diesen Abstand nicht kennt.

Keinen Vorschlag gibt es, wenn

- schon ein Dauerbeleg über diesen Betrag besteht, für denselben Lieferanten oder im gleichen Abstand zum gleichen Tag, auch ein pausierter oder beendeter,
- die nächste Abbuchung ausgeblieben ist, der Vertrag also vermutlich beendet ist,
- eine der Abbuchungen anders als auf einen Beleg oder eine Kategorie gebucht ist, etwa als Geldtransit, Steuer, Darlehen oder privat, oder Haben genau das vorschlägt,
- das Geld ans Finanzamt geht oder Gewerbesteuer ist,
- ein zugeordneter Beleg nach [§ 13b oder als innergemeinschaftlicher Erwerb](belege-ausland.md) gebucht ist: Diese Steuer trägt ein Dauerbeleg nicht,
- dieselbe Gegenpartei den Betrag zuletzt mehrmals im selben Monat abgebucht hat,
- das Konto privat oder ausgeschlossen ist.

### Überweisungen aus Haben

Jede Überweisung einer [SEPA-Datei aus Haben](belege-bezahlen.md#überweisen-sepa-datei) trägt eine eigene Referenz (`HABEN-…`). Taucht sie in der Referenz oder im Verwendungszweck der Abbuchung wieder auf, schlägt Haben den Beleg mit „Überweisung aus Haben (HABEN-…)“ vor, auch wenn der Betrag nach Skonto nicht mehr stimmt oder die Bank den Verwendungszweck kürzt. Wurde mit Skonto überwiesen, bleibt nach **Zuordnen** der Skontobetrag offen; ihn buchst du mit **Rest … als erhaltenes Skonto** aus.

### Lastschriften aus Haben

Für Rechnungen mit Zahlungsart [Lastschrift](rechnungen-zahlung.md#lastschrift) erzeugt Haben [Sammeldateien](rechnungen-zahlung.md#sammeldatei-für-die-bank). Jede Lastschrift darin trägt eine eigene Referenz (`HABEN-…`).

**Sammelgutschrift.** Die Bank schreibt jeden Sammler als eine Summe gut. Mit Einzelangaben (CAMT.053) zerlegt der Import sie in Einzelumsätze. Bleibt es eine Summe, etwa im CSV-Export der DKB, erkennt Haben sie am Betrag und zeigt **Sammler einer Lastschriftdatei**; **Auf … Rechnungen aufteilen** bucht jede Rechnung als [Aufteilung](#aufteilen-splitbuchung). Nennt der Umsatz die Kennung eines Sammlers, im Verwendungszweck, in der Referenz oder in CAMT.053 als `PmtInfId`, kommt nur er in Frage, allein oder mit den übrigen Sammlern seines Einzugstags aus derselben Datei. Ohne Kennung nimmt Haben bei gleichen Summen den ersten passenden; prüfe dann, ob die Bank alle Dateien angenommen hat.

**Rücklastschrift.** Gibt die Bank des Kunden eine Lastschrift zurück (etwa mangels Deckung oder nach einem Widerspruch innerhalb von acht Wochen), bucht deine Bank den Betrag zurück, oft mit einem Entgelt. Erkennt Haben die Lastschrift eindeutig, steht rechts **Rücklastschrift** mit Rechnung, Grund und Entgelt; sonst ordnest du von Hand zu.

**Rechnung wieder öffnen** bucht den Betrag als negative Zahlung auf die Rechnung und das Entgelt als Kontoführung und Bankgebühren; beides ist eine Aufteilung. Beispiel 297,50 € auf eine Rechnung zu 19 % mit 3,00 € Entgelt:

| Konto SKR03 | Konto SKR04 | Soll | Haben |
| --- | --- | ---: | ---: |
| 1400 Forderungen | 1200 Forderungen | 297,50 | |
| 1200 Bank | 1800 Bank | | 297,50 |
| 4970 Nebenkosten Geldverkehr | 6855 Nebenkosten Geldverkehr | 3,00 | |
| 1200 Bank | 1800 Bank | | 3,00 |

Bei **Ist-Versteuerung** geht die Umsatzsteuer zurück auf „nicht fällig“ (SKR03 1776 an 1766, SKR04 3806 an 3816, hier 47,50 €) und wird mit der erneuten Zahlung wieder fällig; bei Soll bleibt sie. Es gilt das Verfahren des Rechnungsjahres ([Wechsel zwischen Ist und Soll](buchhaltung.md#ist--und-soll-versteuerung)). Eine tatsächliche Uneinbringlichkeit ist ein Forderungsausfall ([§ 17 UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html)).

Die Sammelgutschrift davor hebst du erst auf, wenn die Rücklastschrift aufgehoben ist; sonst stünde die Rechnung doppelt offen. Die Rechnung steht danach unter **Lastschriften** zum erneuten Einzug, solange das Mandat gilt. Ob du das Entgelt beim Kunden einforderst, entscheidest du; dafür gibt es die [Mahnung](rechnungen-zahlung.md#mahnwesen) mit Gebühr.

#### Rücklastschrift automatisch zuordnen

Ist am Bankkonto [**Eindeutige Zahlungseingänge und Rücklastschriften automatisch zuordnen**](#eindeutige-zahlungseingänge-automatisch-zuordnen) eingeschaltet, bucht Haben eine Rücklastschrift nach dem Abruf oder Import und im stündlichen Lauf ohne Klick, genau wie **Rechnung wieder öffnen**. Dafür muss alles zutreffen:

- Die Bank nennt den Abgang eine Rückgabe: im Buchungstext, mit einem Grund wie `AM04` oder im Verwendungszweck mit „Rücklastschrift“, „Rückbelastung“, „Return“ oder „Reject“ neben der Referenz. Ein solches Wort allein im Verwendungszweck reicht nicht, weil auch eigene Erstattungen so heißen. Nennt der Buchungstext eine Überweisung, bucht Haben den Abgang nicht.
- Er nennt genau eine Lastschrift aus Haben, mit ihrer Referenz (`HABEN-…`) oder, steht auch im Verwendungszweck eine Rückgabe, mit „Rechnung“ und der ganzen Nummer, und ist nicht vor ihrem Einzug gebucht. Eine zweite Referenz, etwa aus einem anderen Programm, schließt ihn aus. Die Mandatsreferenz allein reicht nicht, weil jede Lastschrift des Mandats sie trägt.
- Als Gegenkonto steht das Konto des Kunden aus dem Mandat, ein eigenes oder keines da. Eine fremde IBAN kann eine Abbuchung mit nachgeahmtem Text sein. Fehlt die IBAN, erkennt Haben das nicht; sieh dir automatisch zugeordnete Rücklastschriften deshalb an.
- Die Gutschrift der Lastschrift ist der Rechnung schon zugeordnet: als aufgeteilte Sammelgutschrift oder als einzelner Eingang mit der Referenz. Eine Sammelgutschrift teilst du also vorher auf. Hat der Kunde selbst überwiesen oder kann noch ein anderer Eingang die Gutschrift sein, der nicht auf Rechnungen gebucht ist, bucht Haben die Rückgabe nicht.
- Über die Lastschrift hinaus gehen höchstens 20,00 € ab. Bei mehr bucht Haben auch die Rückgabe nicht.
- Kein zweiter offener Abgang auf deinen Bankkonten kann dieselbe Lastschrift meinen, und es besteht kein [Dublettenverdacht](#dubletten).
- Für Währung, externe Quelle, stillgelegtes Konto, schon gemeldeten Zeitraum und aufgehobene Zuordnungen gilt dasselbe wie bei den Zahlungseingängen.

Sonst bucht Haben nichts ohne Klick. Kennzeichen, Änderungsprotokoll und Aufheben sind wie bei den Zahlungseingängen; an angebundene Dienste meldet Haben [`rechnung.zahlung`](webhooks.md).

## Zuordnen

1. Umsatz links anklicken. Ohne Auswahl ist der erste offene Umsatz gewählt.
2. Rechts den **Vorschlag** prüfen, oder am Pfeil neben **Zuordnen** mit **Rechnung oder Beleg wählen** einen anderen offenen Posten nehmen, auch eine Voranmeldung.
3. **Betrag** prüfen. Vorbelegt ist der kleinere Wert aus offenem Umsatz und offenem Posten.
4. **Zuordnen** klicken. Ist der Umsatz damit ganz zugeordnet, springt die Auswahl zum nächsten offenen Umsatz.

Tastatur: **Enter** ordnet zu, solange der Fokus nicht in einem Eingabefeld, auf einem Knopf oder Link liegt. **J** springt zum nächsten, **K** zum vorigen Umsatz. Auf der Zeile des gewählten Umsatzes bestätigt **Enter** seinen Vorschlag ([Vorschläge bestätigen](#vorschläge-bestätigen)).

Unter **Zugeordnet** führt „Buchung vom …“ zur Buchung im [Journal](buchhaltung.md#die-seite-buchungen); das Auge **Vorschau** zeigt den Beleg bzw. das PDF der Rechnung.

### Teilzahlungen und mehrere Zuordnungen

Ein Umsatz kann auf mehrere Posten verteilt werden: Betrag verringern, zuordnen, dann für den Rest den nächsten Posten wählen. Rechts steht dann „Noch offen: …“, in der Liste „Teilweise“. Umgekehrt kann eine Rechnung über mehrere Zahlungen bezahlt werden; sie steht bis zum vollen Betrag als „Teilbezahlt“ bzw. „Überfällig“ in der [Rechnungsliste](rechnungen.md#rechnungsliste-und-status). Mehr als den offenen Teil von Umsatz und Posten ordnet Haben nicht zu. Hat sich der offene Betrag inzwischen geändert, etwa in einem zweiten Tab, lehnt Haben **Zuordnen** und **Buchen** ab und nennt den neuen.

Beim ersten Zahlungseingang auf eine Rechnung merkt sich Haben die IBAN der Gegenseite am Kontakt, wenn dort noch keine steht, nicht aber bei einer [Zuordnung ohne Klick](#eindeutige-zahlungseingänge-automatisch-zuordnen). Spätere Zahlungen bekommen dadurch den Grund „IBAN bekannt vom Kontakt“.

### Aufteilen (Splitbuchung)

Zahlungsdienstleister behalten ihre Gebühr ein und zahlen weniger als den Rechnungsbetrag aus. Steuerlich gilt trotzdem das Bruttoprinzip: Die Rechnung ist voll bezahlt (voller Erlös, bei Ist-Versteuerung die volle Umsatzsteuer), die Gebühr ist eine Ausgabe. Dafür teilst du den Umsatz auf.

**Rest als Gebühr:** Ist die gewählte Rechnung höher als der offene Umsatz, steht am Pfeil neben **Zuordnen** unter **Rest ausbuchen** der Knopf **Voll zuordnen, Rest … als Gebühr**. Er ordnet die Rechnung mit ihrem vollen offenen Betrag zu und bucht die Differenz als Kontoführung und Bankgebühren (Nebenkosten des Geldverkehrs, 4970 bzw. 6855).

Beispiel: Rechnung über 4.760,00 €, PayPal zahlt 4.700,00 € aus.

| Konto SKR03 | Konto SKR04 | Soll | Haben |
| --- | --- | ---: | ---: |
| 1200 Bank | 1800 Bank | 4.760,00 | |
| 1400 Forderungen | 1200 Forderungen | | 4.760,00 |
| 4970 Nebenkosten des Geldverkehrs | 6855 Nebenkosten des Geldverkehrs | 60,00 | |
| 1200 Bank | 1800 Bank | | 60,00 |

Auf der Bank bleiben 4.700,00 €, die Rechnung steht auf „Bezahlt“. Bei Ist-Versteuerung kommt die Umbuchung der Umsatzsteuer auf den vollen Rechnungsbetrag dazu (siehe [Buchungen](#buchungen)).

**Frei aufteilen:** Mit **Aufteilen** verteilst du den offenen Teil eines Umsatzes auf bis zu 20 Teile, jeden mit einem Ziel (Rechnung, gebuchter Beleg oder eine Art aus **Direkt buchen**) und einem Betrag: Eingänge positiv, Gebühren und Ausgänge negativ. Auch ein gebuchter Gebührenbeleg in einer Auszahlung geht; so laufen Vorsteuer bzw. § 13b über den Beleg. **Aufteilen und buchen** geht, wenn die Teile genau den offenen Betrag ergeben.

Teile einer Aufteilung hebst du nur gemeinsam auf (**Aufteilung aufheben**): Allein ergäbe ein Teil nicht mehr den Umsatz.

### Rest ausbuchen: Skonto und Forderungsausfall

Zahlt ein Kunde weniger als die Rechnung, bietet Haben unter **Rest ausbuchen** auch **Rest … als Skonto** und **Rest … als Forderungsausfall** an. Die Zahlung wird zugeordnet und der Rest mit dem Datum des Umsatzes ausgebucht, mit denselben Konten wie unter [Ausbuchen](rechnungen-korrigieren.md#ausbuchen): Erlöse und Umsatzsteuer sinken anteilig je Steuersatz (§ 17 UStG). Hat sich der Rest inzwischen geändert, etwa weil in einem zweiten Tab eine andere Zahlung aufgehoben wurde, bucht Haben nichts und nennt den neuen; das gilt auch für erhaltenes Skonto und Kursdifferenzen.

Steht eine Korrektur offen, fehlen die beiden Knöpfe. Bietet Haben auch **Mit Korrektur … zuordnen** nicht an (siehe unten), [verrechne](rechnungen-korrigieren.md#verrechnen-ohne-zahlung) zuerst an der Rechnung die Korrektur; danach sind sie wieder da, und du ordnest die Zahlung zu. Andersherum verteilt Haben die Zahlung bei mehreren Steuersätzen noch nach der vollen Rechnung, und die Umsatzsteuer kann falsch sein.

Hast du selbst Skonto abgezogen, gibt es beim Beleg **Rest … als erhaltenes Skonto**: Verbindlichkeiten an 3730 bzw. 5730 Erhaltene Skonti und an Vorsteuer, anteilig je Steuersatz; die Vorsteuer sinkt im Monat der Ausbuchung ([Vorsteuer (Kz 66)](umsatzsteuer.md#vorsteuer-kz-66)). Bei Belegen mit § 13b, mit Privatanteil oder für Anlagen gibt es das nicht.

**Rechnung minus Korrektur:** Gleichen offene Korrekturen den Rest genau aus, hat der Kunde sie gleich abgezogen. Am Pfeil unter **Mit Korrektur zuordnen** bucht **Mit Korrektur … zuordnen** dann Rechnung und Korrekturen als Aufteilung; ausgebucht wird nichts.

**Korrektur und Skonto:** Zieht der Kunde die Korrektur und dann Skonto ab, rechnet Haben das Skonto vom geminderten Betrag (Rechnung 119,00 €, Korrektur −23,80 €, 2 % Skonto auf 95,20 € = 1,90 €, Zahlung 93,30 €); **Mit Korrektur … zuordnen, Rest … als Skonto** bucht nur diese 1,90 € als Skonto aus.

- Bei mehreren Steuersätzen mindert das Skonto die Entgelte, die nach den Korrekturen übrig sind, nicht den Mix der Rechnung ([§ 17 Abs. 1 Satz 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html)).
- Hat eine Korrektur einen Steuersatz, den die Rechnung nicht hat, gibt es den Knopf nicht; dann teilst du auf und buchst den Rest einzeln.

Einen Forderungsausfall ohne Zahlung, etwa bei Insolvenz des Kunden, buchst du auf der Seite der Rechnung unter **Rest ausbuchen** ([Ausbuchen](rechnungen-korrigieren.md#ausbuchen)). Hebst du die Zuordnung einer Zahlung auf, hebt Haben einen mit ihr ausgebuchten Rest mit auf.

### Skonto auf eigene Rechnungen

Steht auf deiner Rechnung [Skonto](rechnungen-zahlung.md#skonto) und geht in der Frist genau der Zahlbetrag einer Stufe ein, schlägt Haben die Rechnung vor wie bei einem exakten Betrag, etwa mit „Betrag stimmt mit 2 % Skonto (95,20 €), in der Frist“. **Zuordnen, Rest 95,20 € als Skonto** ordnet zu und bucht den Rest als gewährtes Skonto aus. Das gilt nur für ganz offene Rechnungen in Euro ohne offene Korrektur; sonst nimmst du **Rest … als Skonto** von Hand, bei offener Korrektur wie unter [Rest ausbuchen](#rest-ausbuchen-skonto-und-forderungsausfall).

### Kursdifferenz bei Fremdwährung

Rechnungen und Belege in Fremdwährung stehen im Bankabgleich mit ihrem Euro-Betrag zum Kurs der Rechnung (USt-Umrechnungskurs oder eigener Kurs). Die Bank rechnet zum Tageskurs, die Zahlung weicht also meist ab.

Weicht die Zahlung um höchstens 5 % ab, zählt das als Grund „Betrag passt bis auf eine Kursdifferenz (USD)“; vorgeschlagen wird die Rechnung, sobald ein weiterer Grund wie Rechnungsnummer, IBAN oder Name dazukommt. Ist eine Rechnung oder ein Beleg in Fremdwährung gewählt, bietet Haben **Ausgleichen, … als Kursdifferenz** an:

- **Weniger** als offen: Die Zahlung wird zugeordnet, der Rest ausgebucht.
- **Mehr** als offen: Haben teilt den Umsatz auf, den offenen Betrag auf die Rechnung bzw. den Beleg und den Überschuss als Kursdifferenz.

Die Differenz ist Aufwand oder Ertrag aus Kursdifferenzen, ohne Umsatzsteuer; die Umsatzsteuer bleibt beim Kurs der Rechnung (§ 16 Abs. 6 UStG):

| Fall | SKR03 | SKR04 |
| --- | --- | --- |
| Kunde zahlt weniger, du zahlst mehr | 2150 Aufwendungen aus der Währungsumrechnung | 6880 |
| Kunde zahlt mehr, du zahlst weniger | 2660 Erträge aus der Währungsumrechnung | 4840 |

Beispiel: Rechnung über 1.190,00 USD, zum USt-Kurs 1.100,63 €; der Kunde überweist 1.095,00 €. Haben bucht 5,63 € auf 2150 gegen Forderungen. Die Umsatzsteuer wird bei Ist trotzdem voll fällig; in der EÜR stehen die Erlöse voll und die 5,63 € als „Aufwendungen aus Kursdifferenzen“.

Hebst du die Zuordnung auf, hebt Haben Ausbuchung bzw. Aufteilung mit auf.

### Vorschläge ohne Rechnung und Geldtransit

Gibt es keinen passenden offenen Posten oder steht er schon bei einem anderen Umsatz, schlägt Haben anhand der Kontozwecke eine Buchung ohne Rechnung vor, unter **Direkt buchen** als **Vorschlag**, mit der Begründung hinter dem Fragezeichen. Der Umsatz steht dann in der Liste auf „Vorschlag“.

- **Gegenkonto ist ein eigenes Konto** (Gegen-IBAN gehört zu einem deiner Konten): Geldtransit; ist das Gegenkonto ein Privatkonto, Privat (auf dem Privatkonto selbst gibt es keinen Vorschlag). Das [private Konto eines Zahlungsdienstleisters](bank-zahlungsdienstleister.md#privat-genutztes-konto) hat keine IBAN; dort zählen Name des Anbieters und Gegenbetrag.
- **Steuerkonto, Gegenpartei ist das Finanzamt** (Finanzamt, Finanzkasse, Landeshauptkasse, Bundeskasse und ähnliche) **und der Verwendungszweck nennt die Umsatzsteuer** („USt“, „Umsatzsteuer“, „Voranmeldung“): Umsatzsteuer-Voranmeldung (Zahlung oder Erstattung); nennt er die Sondervorauszahlung („Sondervorauszahlung“, „SVZ“, „1/11“), stattdessen Sondervorauszahlung bei Dauerfristverlängerung (Zahlung oder Erstattung). Nennt er eine andere Steuer oder gar keine, gibt es keinen Vorschlag: Auf dem Steuerkonto liegt oft auch die Rücklage für die private Einkommensteuer. Auf anderen Konten schlägt Haben die Umsatzsteuer nie vor.
- **Abbuchung der Minijob-Zentrale** (Knappschaft-Bahn-See), höchstens über die offenen SV-Beiträge aus den festgeschriebenen Lohnabrechnungen: SV-Beiträge an Krankenkasse oder Minijob-Zentrale. In der Liste ohne Markierfeld.

Findet Haben auf dem anderen Konto die Gegenbuchung (umgekehrter Betrag, höchstens fünf Tage auseinander, noch offen), bucht **Beide Seiten als Geldtransit buchen** beide Umsätze über das Geldtransitkonto (1360 bzw. 1460), wo sie sich aufheben. Mehrere Überträge mit eindeutiger Gegenbuchung bestätigst du [gemeinsam](#vorschläge-bestätigen).

Nennen Bankumsatz und PayPal-Konto [dieselbe Referenz](bank-zahlungsdienstleister.md#abgleich-über-die-referenz), geht dieser Geldtransit auch einem passenden Beleg vor. Er steht ohne **Direkt buchen** gleich am Umsatz, und die fünf Tage gelten nicht. Eine Notiz dazu trägst du unter **Direkt buchen** ein oder ergänzt sie danach unter **Zugeordnet**.

Ohne Vorschlag, etwa bei einem Konto „Anderer Zahlungsdienstleister“, dessen Gegenpartei Haben nicht an einem Namen erkennt, wählst du die Gegenbuchung selbst: Unter **Geldtransit mit eigenem Konto** nennt die Liste die Umsätze auf anderen eigenen Konten mit umgekehrtem Betrag, höchstens fünf Tage auseinander, beide noch ganz offen. Auf einer Seite muss ein [Zahlungsdienstleister](bank-zahlungsdienstleister.md#auszahlungen) liegen, oder es ist die [Sammelabbuchung einer Kreditkarte](#kreditkarte). **Beide Seiten als Geldtransit buchen** bucht dann beide Umsätze in einem Schritt, auch zwischen zwei Zahlungsdienstleistern; zwischen zwei Bankkonten entscheidet weiter das Gegenkonto.

### Aus früheren Zuordnungen gelernt

Greift keine der Regeln oben, schlägt Haben die Buchungsart vor, mit der du frühere Umsätze derselben Gegenpartei (Gegen-IBAN, sonst Name) in derselben Richtung mindestens zweimal und mehrheitlich gebucht hast, etwa „3 von 4 Umsätzen mit dieser Gegen-IBAN so gebucht, zuletzt am 01.10.2026“.

So gelernt werden:

- Kontoführung und Bankgebühren, Privat, Spenden, Mahngebühren und Verzugszinsen (vom Kunden und an Lieferanten) und Zinserträge;
- [Einnahmen und Ausgaben auf eine Kategorie](#auf-eine-kategorie-buchen), jede Kategorie und jeder Steuersatz für sich, auch mit eigenem Aufwandskonto: Hast du die Gebühr eines Anbieters zweimal als Telefon gebucht, steht beim dritten Mal „Ausgabe: Telefon (4920)“ (SKR03; in SKR04 „Telefon (6805)“) als Vorschlag da. Eine Kategorie, die am Tag des Umsatzes nicht buchbar wäre, schlägt Haben nicht vor.

Nie gelernt werden Geldtransit, alles mit dem Finanzamt, Lohn, Sozialversicherung, Steuerzahlungen und Darlehen.

Gebucht wird erst mit **Buchen** oder [**… bestätigen**](#vorschläge-bestätigen); gelernte Vorschläge bucht Haben nie von selbst, auch nicht mit der [automatischen Zuordnung](#eindeutige-zahlungseingänge-automatisch-zuordnen).

### Direkt buchen

Für Umsätze ohne Rechnung oder Beleg klickst du **Direkt buchen**, wählst unter **Buchen als** die Art und klickst **Buchen**. Die Konten jeder Art stehen unter [Buchungssätze](buchhaltung-buchungssaetze.md#bankumsätze-ohne-rechnung-oder-beleg).

Bei Direktbuchungen auf eine Kategorie sowie bei Bank- und Mahngebühren, Verzugszinsen und Zinserträgen kannst du [KOST1 und KOST2](buchhaltung.md#kostenstellen) wählen. Unter **Name und Zweck** legst du die Vorbelegung je Bank- oder Zahlungsdienstleisterkonto fest, etwa für einen Stripe-Shop. Du kannst sie beim Buchen und je Teil einer Aufteilung ändern oder **Ohne Kostenstelle** wählen. Die Erlös- oder Aufwandszeile erhält die Kennung, die Umsatzsteuer einer Einnahme nur die KOST1 ([Kostenstellen](buchhaltung.md#kostenstellen)). Zahlungen auf bereits gebuchte Rechnungen und Belege übernehmen keine eigene Kontovorgabe; wie ihre Steuer, Skonti und Ausbuchungen die KOST1 der Rechnung oder des Belegs übernehmen, steht unter [Kostenstellen](buchhaltung.md#kostenstellen).

Bei eingeschalteten [Sphären](buchhaltung.md#sphären) braucht jede dieser Buchungen eine KOST1 mit Sphäre. Schritte, in denen Haben die Gebühr selbst bucht, bieten keine Auswahl: **Zuordnen und Gebühr buchen**, **Rest … als Gebühr**, die Rücklastschriftgebühr und die [automatisch gebuchten PayPal-Gebühren](bank-zahlungsdienstleister.md#paypal-gebühren-automatisch-buchen). Sie nehmen die Vorbelegung des Kontos. Hinterlege dort eine KOST1 mit Sphäre, auch neu, wenn du die bisherige archivierst.

Auch beim [Darlehen](bank-steuern-darlehen.md#darlehen) wählst du KOST1 und KOST2, vorbelegt aus dem Darlehen statt aus dem Konto; eine Sphäre verlangt Haben dort nicht.

- **Privat (Entnahme oder Einlage)**, in der GbR mit Auswahl des Gesellschafters; in GmbH und UG stattdessen **Gesellschafter (Verrechnungskonto)**.
- **Spende (privat, Sonderausgabe)**, nur im Einzelunternehmen, siehe unten.
- **Geldtransit (eigenes Konto)**.
- **Umsatzsteuer-Voranmeldung (Zahlung oder Erstattung):** bucht ohne Bezug auf eine Voranmeldung; besser ordnest du die [Voranmeldung](#voranmeldung-zahllast-und-erstattung) als offenen Posten zu.
- **Sondervorauszahlung bei Dauerfristverlängerung (Zahlung oder Erstattung)** ([Umsatzsteuer](umsatzsteuer.md#buchen)).
- **Kontoführung und Bankgebühren**.
- **Mahngebühren und Verzugszinsen (vom Kunden)** aus deinen [Mahnungen](rechnungen-zahlung.md#mahnwesen).
- **Mahngebühren an Lieferanten (gezahlt)** und **Verzugszinsen an Lieferanten (gezahlt)**, siehe unten.
- **Zinserträge:** Guthabenzinsen auf ein betriebliches Konto, ohne Umsatzsteuer (§ 4 Nr. 8 Buchst. a UStG); mit einbehaltener Kapitalertragsteuer siehe [Zinserträge](bank-steuern-darlehen.md#zinserträge-mit-kapitalertragsteuer).
- **Steuerzahlung oder Erstattung** an Finanzamt oder Gemeinde: [Steuerzahlungen](bank-steuern-darlehen.md#steuerzahlungen).
- **Einnahme oder Ausgabe (Kategorie, Steuersatz):** [Auf eine Kategorie buchen](#auf-eine-kategorie-buchen).
- **Aufladung Guthaben** (nicht in GmbH und UG): [Aufladung eines Guthabens](#aufladung-eines-guthabens).
- **Überzahlung eines Kunden** und **Rückzahlung einer Überzahlung**: [Überzahlung eines Kunden](#überzahlung-eines-kunden).
- **Darlehen:** Auszahlung, Tilgung, Zinsen oder Gebühren, siehe [Darlehen](bank-steuern-darlehen.md#darlehen).
- **Kapitalertragsteuer an das Finanzamt (Ausschüttung)**, nur GmbH und UG.
- **Lohn/Gehalt an Mitarbeiter**, **Lohnsteuer-Anmeldung (Zahlung oder Erstattung)**, **SV-Beiträge an Krankenkasse oder Minijob-Zentrale**: bezahlen eine festgeschriebene [Lohnabrechnung](lohn.md#buchung). Eine Lastschrift des Finanzamts über genau den Gesamtbetrag einer übermittelten [Lohnsteuer-Anmeldung](lohn.md#lohnsteuer-anmeldung) schlägt Haben als „Lohnsteuer-Anmeldung (Zahlung oder Erstattung)“ vor.

Eine **Spende** vom Geschäftskonto ist im Einzelunternehmen eine Entnahme, abziehbar privat als Sonderausgabe (§ 10b EStG). Haben bucht sie auf „Zuwendungen, Spenden“ (SKR03 1840, SKR04 2250); die Summe trägst du mit der Zuwendungsbestätigung in Mein ELSTER als Sonderausgabe ein. In GmbH und UG gibt es die Auswahl nicht: Dort ist eine Spende Aufwand mit eigenem Abzug (§ 9 Abs. 1 Nr. 2 KStG). Bekommt deine gemeinnützige GmbH oder UG eine Spende, buchst du sie als [Spende (erhalten)](#spende-und-zuschuss).

**Mahngebühren und Verzugszinsen an Lieferanten:** Zahlst du sie mit der Rechnung, teilst du die Abbuchung mit **Aufteilen** auf den Beleg und „Mahngebühren an Lieferanten (gezahlt)“ bzw. Verzugszinsen auf. Beides ist Aufwand ohne Vorsteuer, weil kein Entgelt für eine Leistung; die Zinsen stehen in der EÜR als übrige Schuldzinsen (§ 4 Abs. 4a EStG).

**Notiz:** Beim Buchen, auch je Teil einer Aufteilung, kannst du unter **Notiz (optional)** bis zu 200 Zeichen festhalten, etwa wofür gezahlt wurde. Unter **Zugeordnet** ergänzt oder änderst du sie später (**Notiz hinzufügen**, **Notiz ändern**), auch in abgeschlossenen Jahren, denn die Buchung bleibt unverändert; ein leeres Feld entfernt sie. Beim Geldtransit steht eine beim Buchen eingetragene Notiz an der Zuordnung des gewählten Umsatzes. Jede Änderung steht im [Änderungsprotokoll](buchhaltung.md#änderungsprotokoll). Nach dem Aufheben ist sie nur noch zu lesen und geht nicht auf eine neue Zuordnung über. Die Notiz steht im Jahresarchiv in `bank/zuordnungen.csv` und im [DATEV-Buchungstext](exporte.md), nicht im Journal.

Im Journal steht als Buchungstext die Gegenseite mit der Art, etwa „Finanzamt Regensburg · USt-Vorauszahlung“. Für Ausgaben mit Rechnung gilt: erst den Beleg unter [Belege](belege.md) hochladen und buchen, dann hier zuordnen. Direkt gebuchte Ausgaben haben keine Vorsteuer.

### Aufladung eines Guthabens

Zahlst du ein Guthaben ein, das erst später über eine Rechnung verbraucht wird, etwa beim Mobilfunk- oder Hosting-Anbieter, gibt es beim Mehrzweck-Gutschein für die Aufladung selbst keine Rechnung. Dann ordnest du den Umsatz als **Aufladung Guthaben** zu und wählst die Ausgabe-**Kategorie**.

Gebucht wird das Konto der Kategorie gegen die Bank, ohne Vorsteuer und ohne Beleg; im Einzelunternehmen ist die Aufladung im Monat der Zahlung Betriebsausgabe (§ 11 Abs. 2 EStG). Die Aufladung trägt keine Umsatzsteuer (§ 3 Abs. 15 UStG); ein Einzweck-Gutschein ist dagegen schon eine Leistung mit Rechnung (§ 3 Abs. 14 UStG) und geht über [Belege](belege.md). Faustregel: Gibt es zur Zahlung selbst eine Rechnung mit Umsatzsteuer, buchst du den Beleg, sonst die Aufladung. Die Einordnung im Einzelfall mit Steuerberatung abstimmen.

Die spätere Rechnung über den Verbrauch buchst du als Beleg und [verrechnest sie dort mit der Aufladung](belege-bezahlen.md#mit-einer-aufladung-verrechnen) ([#1908](https://github.com/Speicherstadt/haben/issues/1908)). Erst sie bringt die Vorsteuer. Eine verrechnete Aufladung hebst du erst auf, wenn die Verrechnung aufgehoben ist. Wie viel Guthaben übrig ist, steht am [Kontakt des Anbieters](kontakte.md#restguthaben-beim-anbieter).

In GmbH und UG gibt es die Aufladung nicht: Dort bleibt der gezahlte Betrag bis zur Rechnung ein Vermögensgegenstand (§ 246 Abs. 1 Satz 1 HGB). Dasselbe gilt im [bilanzierenden Einzelunternehmen](einzelunternehmen-bilanz.md): Nutze sie dort nicht, auch die Verrechnung gibt es nicht.

### Überzahlung eines Kunden

Zahlt ein Kunde mehr, als die Rechnung offen hat, etwa doppelt oder auf eine schon bezahlte Rechnung, gehört der Mehrbetrag nicht zum Entgelt für die Leistung ([§ 10 Abs. 1 Satz 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__10.html)). Haben bucht ihn erfolgsneutral auf das Verrechnungskonto (durchlaufende Posten), bis du ihn zurückzahlst.

1. Den Eingang anklicken und die Rechnung wählen. Ist der Eingang höher als ihr offener Betrag (Rechnung in Euro, ohne offene Korrektur), steht am Pfeil neben **Zuordnen** unter **Rest ausbuchen** der Knopf **Voll zuordnen, Rest … als Überzahlung**. Gebucht wird eine [Aufteilung](#aufteilen-splitbuchung), die du nur gemeinsam aufhebst. Ein Eingang ganz ohne Rechnung geht über **Direkt buchen** und **Überzahlung eines Kunden**.
2. Zahlst du zurück, den Ausgang anklicken, **Direkt buchen** und **Rückzahlung einer Überzahlung** wählen. Unter **Überzahlung** steht jede mit offenem Rest; vorbelegt ist die derselben Gegenpartei, deren Rest genau zum Ausgang passt, sonst ihre älteste, ohne eine dieser Gegenpartei die älteste überhaupt. **Buchen** klicken.

Beispiel: Rechnung über 100,00 €, der Kunde überweist 120,00 €. Die 100,00 € bucht Haben wie jede Zahlung, die 20,00 €:

| Konto SKR03 | Konto SKR04 | Soll | Haben |
| --- | --- | ---: | ---: |
| 1200 Bank | 1800 Bank | 20,00 | |
| 1590 Verrechnungskonto (durchlaufende Posten) | 1370 Verrechnungskonto (durchlaufende Posten) | | 20,00 |

Die Rückzahlung bucht dieselben Konten mit vertauschten Seiten. Voranmeldung und EÜR ändern sich nicht; in der Bilanz von GmbH und UG steht ein offener Rest unter den sonstigen Verbindlichkeiten.

- Eine Überzahlung kann in Teilen zurückgezahlt werden, zusammen höchstens bis zu ihrem Betrag. Unter **Zugeordnet** steht bei der Rückzahlung, von welchem Tag die Überzahlung stammt.
- Eine Überzahlung hebst du erst auf, wenn ihre Rückzahlungen aufgehoben sind.
- Soll der Mehrbetrag eine spätere Rechnung bezahlen, ordnest du nur den Betrag der Rechnung zu und den offenen Rest später der neuen Rechnung ([Teilzahlungen](#teilzahlungen-und-mehrere-zuordnungen)).

### Auf eine Kategorie buchen

Eine Einnahme ohne Rechnung, etwa die Zahlung eines Privatkunden, oder eine kleine Ausgabe ohne Beleg buchst du unter **Direkt buchen** als **Einnahme oder Ausgabe (Kategorie, Steuersatz)**. Das geht auch als Teil einer Aufteilung.

- **Kategorie:** in einem Suchfeld wählen; die Nummer des Kontos („Telefon (6805)“ in SKR04), die Bezeichnung, die Gruppe oder ein Stichwort („Karton“ für Verpackungsmaterial) finden sie.
- **Steuersatz:** bei Erlösen und sonstigen betrieblichen Erträgen außerdem 19 % oder 7 %.
- **Eigenes Konto:** Hast du zu einer Ausgabekategorie ein [eigenes Aufwandskonto](buchhaltung.md#eigene-konten) angelegt, wählst du es hier; leer heißt das Konto der Kategorie. In EÜR, BWA und Voranmeldung zählt es wie seine Kategorie.

Gebucht wird nur auf eine Kategorie, nicht frei auf ein Konto mit Steuerschlüssel; für Vorgänge ohne Bankumsatz gibt es [freie Buchungen mit Steuerschlüssel](buchhaltung.md#manuelle-und-freie-buchungen). Die Karte **Wird gebucht** zeigt vorher, was Haben bucht.

| Kategorie | SKR03 | SKR04 | Voranmeldung | EÜR (Einzelunternehmen) |
| --- | --- | --- | --- | --- |
| Erlöse 19 % | 8400, Steuer 1776 | 4400, Steuer 3806 | Kz 81 im Monat der Zahlung, bei Ist und Soll | Einnahme netto, Steuer als vereinnahmte Umsatzsteuer |
| Erlöse 7 % | 8300, Steuer 1771 | 4300, Steuer 3801 | Kz 86 im Monat der Zahlung, bei Ist und Soll | ebenso |
| Erlöse als Kleinunternehmer | 8192 | 4184 | – | Einnahme als Kleinunternehmer |
| Sonstige betriebliche Erträge 19 % / 7 % | 8603, Steuer 1776 / 1771 | 4830, Steuer 3806 / 3801 | Kz 81 / 86 im Monat der Zahlung, bei Ist und Soll | Einnahme netto, Steuer als vereinnahmte Umsatzsteuer |
| Steuerfreie Erlöse (§ 4 Nr. 8–29 UStG) | 8100 | 4100 | Kz 48 im Leistungszeitraum | Umsatzsteuerfreie Betriebseinnahme im Zahlungsjahr |
| Nicht steuerbare Einnahme (z. B. Schadenersatz) | 2742 | 4970 | – | [Nicht steuerbare Betriebseinnahme](auswertungen.md#bruttomethode) |
| Karten-Cashback | [8603](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11174%20SKR03%20BilrUg.pdf#page=27) | [4830](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11175%20SKR04%20BilrUg.pdf#page=17) | – | [Nicht steuerbare Betriebseinnahme](auswertungen.md#bruttomethode) |
| Spende (erhalten), Zuschuss (ohne Gegenleistung), nur mit [Sphären](buchhaltung.md#sphären) | 8603 | 4830 | – | entfällt (GmbH und UG) |
| Ausgabekategorie, z. B. Telefon | Konto der Kategorie ([Belegkategorien](buchhaltung.md#aufwandskonten-der-belegkategorien)) | ebenso | keine Vorsteuer | Ausgabe brutto in der Zeile der Kategorie |

Für Buchungsjahre bis 2024 steht statt 8192 bzw. 4184 das Konto 8195 bzw. 4185 ([Neue Ausgabe des Kontenrahmens](buchhaltung.md#neue-ausgabe-des-kontenrahmens)).

??? info "Beispiel: Ein Privatkunde überweist für eine Reparatur 119,00 €, Erlöse 19 %"

    | Konto SKR03 | Konto SKR04 | Soll | Haben |
    | --- | --- | ---: | ---: |
    | 1200 Bank | 1800 Bank | 119,00 | |
    | 8400 Erlöse 19 % USt | 4400 | | 100,00 |
    | 1776 Umsatzsteuer 19 % | 3806 | | 19,00 |

- **Erlöse:** Die Umsatzsteuer entsteht mit der Leistung, nicht mit einer Rechnung (§ 13 Abs. 1 Nr. 1 UStG); an Privatkunden musst du keine Rechnung ausstellen (§ 14 Abs. 2 Satz 1 Nr. 2 UStG).
    - Ohne Rechnung kennt Haben nur den Tag der Zahlung; daran wird die Steuer fällig, bei Ist und bei Soll, auch für eine Anzahlung (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG).
    - Liegt die Leistung bei Soll in einem früheren Monat als die Zahlung, gehört der Umsatz in den Monat der Leistung; dann schreibe besser eine Rechnung.
    - Reverse Charge, innergemeinschaftliche Lieferungen und Ausfuhren erfasst du über eine [Rechnung](rechnungen.md). Für steuerpflichtige Arbeiten an einem Grundstück gilt auch für Privatkunden eine Rechnungspflicht. Als Kleinunternehmer gibt es keinen Steuersatz (§ 19 UStG). [§ 14 Abs. 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html)
- **Sonstige betriebliche Erträge:** für steuerpflichtige Erträge außerhalb deines Hauptgeschäfts, etwa die Vergütung für eine gelegentliche Dienstleistung. Haben bucht die Umsatzsteuer wie bei Erlösen am Tag der Zahlung; die Hinweise oben zu Anzahlung und Soll-Versteuerung gelten auch hier. Als Kleinunternehmer steht die Kategorie nicht zur Wahl.
    - Manche Erträge sind von der Einkommensteuer befreit, obwohl Umsatzsteuer anfällt (etwa [§ 3 Nr. 72 EStG](https://www.gesetze-im-internet.de/estg/__3.html)). Haben rechnet das nicht heraus; kläre es mit der Steuerberatung.
- **Steuerfreie Erlöse nach § 4 UStG:** Wähle die Kategorie für einen Zahlungseingang, der eine bereits erbrachte steuerfreie Leistung im Inland vollständig bezahlt. Gib **Befreiungsvorschrift** und **Leistungsdatum** ein und bestätige den vollständigen Betrag. Bei einer Aufteilung muss der erfasste Anteil die Leistung vollständig bezahlen. Bei § 4 Nr. 8 Buchstabe a–h, Nr. 9 Buchstabe a und Nr. 10 gibst du zusätzlich an, ob es ein Hilfsumsatz ist. An- und Teilzahlungen erfasst du über die [Rechnung](rechnungen.md). [§ 19 Abs. 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html) · [Amtliche Anleitung zur Voranmeldung, Zeile 23](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2025-12-29-vordruckmuster-USt-voranmeldung-2026.pdf?__blob=publicationFile&v=7#page=10)
- **Nicht steuerbare Einnahme:** für betrieblichen Schadenersatz und vergleichbare Entschädigungen ohne Leistungsaustausch, auch als Kleinunternehmer; prüfe das anhand der Abrechnung. Sie zählt weder in der Voranmeldung noch im Gesamtumsatz nach § 19 UStG. [UStAE 1.3 Abs. 1](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/Umsatzsteuer-Anwendungserlass-aktuell.pdf?__blob=publicationFile&v=57#page=31) · [BMF-Schreiben zur Anlage EÜR 2026](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2026-09-01-anlage-EUER-2026.pdf?__blob=publicationFile&v=4#page=15)
- **Karten-Cashback:** für eine eigenständige betriebliche Gutschrift des Kartenanbieters ohne Leistungsaustausch. Sie erhöht den Gewinn und bleibt außerhalb der Voranmeldung und des Gesamtumsatzes nach § 19 UStG ([§ 1 Abs. 1 Nr. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__1.html), [§ 19 Abs. 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html)). Für eine Erstattung von Kartenentgelten oder einen Preisnachlass des Lieferanten gilt die zugehörige Ausgabe als Ausgangspunkt.
- **Spende (erhalten)** und **Zuschuss (ohne Gegenleistung):** nur mit eingeschalteten Sphären, siehe [Spende und Zuschuss](#spende-und-zuschuss).
- **Ausgaben:** brutto als Aufwand, ohne Vorsteuer: Die Vorsteuer darfst du nur mit einer Rechnung abziehen (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG). Hast du eine, buche sie als [Beleg](belege.md). Nicht direkt buchen lassen sich Anlagegüter und geringwertige Wirtschaftsgüter (Anlagenverzeichnis), die Einfuhrumsatzsteuer (Bescheid des Zolls), Bewirtung (Bewirtungsbeleg, § 4 Abs. 5 Satz 1 Nr. 2 Satz 2 EStG) und Geschenke (Empfänger, § 4 Abs. 7 EStG).
- Bei regulären direkt gebuchten Erlösen und sonstigen betrieblichen Erträgen bucht eine Zahlung in Gegenrichtung, etwa die Erstattung an einen Privatkunden, die Seiten umgekehrt. Sie mindert im Monat der Erstattung die Einnahme und gegebenenfalls die Umsatzsteuer.

Bei steuerfreien Erlösen zählt für die Umsatzsteuer das Leistungsdatum. Ist die Voranmeldung oder Jahreserklärung schon abgegeben, weist Haben auf eine mögliche Berichtigung hin. Liegt die Leistung in einem abgeschlossenen Wirtschaftsjahr, sperrt Haben die Buchung auch bei späterer Zahlung.

**Externen Beleg anhängen** — Öffne den gebuchten Umsatz und wähle unter **Zugeordnet** beim steuerfreien Teil **Beleg hochladen (PDF)**. Die Datei (bis 20 MB) bleibt auch nach einer Aufhebung an der ursprünglichen Zuordnung. Sie löst keine weitere Buchung aus.

Kategorie, Steuersatz und eigenes Aufwandskonto stehen an der Zuordnung, gesperrt und versiegelt. Bei steuerfreien Erlösen bewahrt die Zuordnung auch Befreiungsvorschrift, Leistungsdatum und gegebenenfalls die Angabe zum Hilfsumsatz. Bei einer Aufhebung übernimmt die Gegenzeile diese Angaben. Direkt auf Erlöse oder sonstige betriebliche Erträge gebuchte Umsätze erscheinen in den Quellen der [Voranmeldung](umsatzsteuer.md#quellen-aufklappen) als „Direktbuchung“.

### Spende und Zuschuss

Für eine steuerbegünstigte GmbH oder UG mit eingeschalteten [Sphären](buchhaltung.md#sphären) stehen unter **Einnahme oder Ausgabe (Kategorie, Steuersatz)** zwei weitere Kategorien:

- **Spende (erhalten):** Geld ohne Gegenleistung. Beispiel: Eine Nachbarin überweist 50,00 € für die Jugendarbeit.
- **Zuschuss (ohne Gegenleistung):** Geld für die laufende Arbeit. Beispiel: Die Stadt überweist 500,00 € für das laufende Jahr und bekommt dafür keine Leistung.

Beides ist kein Umsatz und steht weder in der Voranmeldung noch im Gesamtumsatz nach § 19 UStG ([§ 1 Abs. 1 Nr. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__1.html), [UStAE 10.2 Abs. 7](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/Umsatzsteuer-Anwendungserlass-aktuell.pdf?__blob=publicationFile&v=57#page=445)). Bar erhaltenes Geld trägst du [in der Kasse](kasse.md#bareinnahme-ohne-rechnung) ein.

Nicht hierher gehören:

- **Sponsoring mit Gegenleistung**, etwa Werbung auf dem Plakat: Schreibe eine [Rechnung](rechnungen.md) oder buche Erlöse.
- **Zuschüsse als Bezahlung** für eine Leistung an den Geldgeber oder an andere, etwa ein Betrag je Teilnehmer, der den Kurspreis senkt ([UStAE 10.2 Abs. 2 bis 6](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/Umsatzsteuer-Anwendungserlass-aktuell.pdf?__blob=publicationFile&v=57#page=442)): ebenso.
- **Investitionszuschüsse** für eine Anschaffung: Kläre die Buchung mit der Steuerberatung.
- **Rückzahlbare Mittel:** Sie sind ein [Darlehen](bank-steuern-darlehen.md#darlehen).

Gebucht wird auf „Sonstige betriebliche Erträge“ (SKR03 8603, SKR04 4830). Diese Konten sind eine Vorgabe von Haben, stimme sie mit deiner Steuerberatung ab. Die Art steht vorn im Buchungstext, auch im DATEV-Export. Unter **Auswertungen** nennt die [Berechnungsgrundlage](auswertungen.md#gesamtumsatz-nach--19-ustg) jede Spende und jeden Zuschuss getrennt von Schadenersatz und Erlösen; du findest sie dort mit **Einordnung** „Ausgenommen“.

## Weiter

<a id="steuerzahlungen"></a><a id="darlehen"></a><a id="google-play-und-app-store"></a>Zahlungen an Finanzamt und Gemeinde, Erstattungen und Darlehen stehen unter [Steuerzahlungen und Darlehen](bank-steuern-darlehen.md), Konten bei PayPal, Stripe, Shopify Payments, eBay, Etsy, Amazon, SumUp, Google Play und App Store unter [Zahlungsdienstleister](bank-zahlungsdienstleister.md).

## Buchungen

Gebucht wird mit dem Buchungsdatum des Bankumsatzes. Die Buchungssätze für Zahlungseingang (bei Ist-Versteuerung mit der Umbuchung der Steuer), Zahlung eines Belegs und direkte Buchungen stehen unter [Buchungssätze](buchhaltung-buchungssaetze.md#zahlungseingang-auf-eine-rechnung). Statt der Bank steht dort ein eigenes [Sachkonto](#sachkonto), beim Zahlungsdienstleister sein Verrechnungskonto, auf einem privaten Konto Entnahme bzw. Einlage. Bezahlt der Kunde bar, erfasst du das im [Kassenbuch](kasse.md#rechnung-bar-bezahlt); der Bankabgleich sieht danach nur noch den offenen Rest.

> [!IMPORTANT]
> Gleiche die Konten vor dem Echtbetrieb mit deiner Steuerberatung ab.

## Zuordnung aufheben

Unter **Zugeordnet** steht neben jeder Zuordnung **Aufheben**, bei einer Aufteilung **Aufteilung aufheben** für alle Teile.

- **Tag der Aufhebung:** Der Dialog fragt danach; vorbelegt ist der Buchungstag der Zahlung, solange deren Zeitraum nicht gemeldet ist, sonst heute. Er darf nicht in der Zukunft und nicht vor der Zuordnung liegen.
- **Gegenbuchung:** Haben löscht nichts, sondern bucht an diesem Tag die ursprüngliche Buchung mit vertauschten Seiten zurück („Storno: …“).
- **Danach:** Die aufgehobene Zuordnung bleibt durchgestrichen sichtbar, der Betrag ist wieder offen.

Eine Aufhebung in einem schon gemeldeten Zeitraum bleibt erlaubt. Die Gegenbuchung wirkt an ihrem Tag, die abgegebene Voranmeldung ändert sich nicht nachträglich.

Liegt die Zahlung in einem abgeschlossenen Jahr, lehnt Haben die Aufhebung ab. Korrigiere dann mit einer Buchung im offenen Jahr, etwa einer Stornorechnung oder einer Direktbuchung auf die betroffene Kategorie.

Zwei Fälle sind zu unterscheiden.

**Die Bemessungsgrundlage ändert sich nachträglich**, etwa durch Rückzahlung, Storno oder Ausfall. Dann greift [§ 17 Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html), und die Berichtigung gehört in den Zeitraum, in dem die Änderung eintritt. Dafür ist der Tag der Aufhebung richtig.

**Die Zuordnung war von Anfang an falsch**, etwa auf die falsche Rechnung oder ohne jede Kundenzahlung. Bei Ist-Versteuerung entsteht die Steuer mit der Vereinnahmung ([§ 13 Abs. 1 Nr. 1 Buchstabe b UStG](https://www.gesetze-im-internet.de/ustg_1980/__13.html)). Soll die Berichtigung unmittelbar im Monat der Zahlung wirken, wähle bei der Aufhebung den Tag der Zahlung. Bei einer bereits abgegebenen fehlerhaften Anmeldung gilt [§ 153 Abs. 1 AO](https://www.gesetze-im-internet.de/ao_1977/__153.html).

Ordnest du einen aufgehobenen Betrag unter **Aufgehobene Zuordnung** erneut zu, bucht Haben ihn zum Tag der Aufhebung: Wird eine März-Zahlung im Juli aufgehoben und derselben Leistung neu zugeordnet, gleichen sich die beiden Juli-Buchungen aus. Einen bisher freien Teil buchst du über **Noch nie zugeordnet** zum Buchungstag des Umsatzes.

Beim [Stornieren eines Belegs](belege.md#stornieren-und-neu-erfassen) kann Haben dessen Bankzuordnungen in derselben Aktion aufheben.

## Gegenläufige Umsätze verrechnen

Manche Umsätze heben sich auf, ohne dass Geld fließt: Bei einer Kartenprüfung bucht etwa PayPal 1,00 € ab und am nächsten Tag wieder zurück. Solche Paare verrechnest du miteinander, ohne Buchung.

1. Einen der beiden Umsätze links anklicken. Gibt es auf demselben Konto einen ganz offenen Umsatz mit genau dem umgekehrten Betrag, steht rechts am Pfeil neben dem Hauptknopf **Mit Gegenumsatz verrechnen**.
2. Unter **Gegenumsatz** den passenden wählen; der zeitlich nächste steht oben.
3. Unter **Notiz** den Grund eintragen, etwa „PayPal-Autorisierung mit automatischer Rückbuchung“. Ohne Notiz geht es nicht.
4. **Verrechnen** klicken. Beide Umsätze stehen danach in der Liste als „Verrechnet“ unter **Zugeordnet**, rechts unter **Verrechnet** mit Gegenumsatz und Notiz.

<!-- Trennt die Listen -->

- Voranmeldung, EÜR, Journal und DATEV-Export bleiben unverändert; die Verrechnung steht im [Änderungsprotokoll](buchhaltung.md#änderungsprotokoll) und im [Jahresexport](exporte.md#jahresexport).
- Es geht nur mit zwei Umsätzen auf demselben Konto, die zusammen genau 0,00 € ergeben und beide ohne Zuordnung sind.
- **Aufheben** neben der Verrechnung macht beide wieder offen, außer beim [Storno eines Umsatzes von Hand](bank-von-hand.md#stornieren); die aufgehobene Verrechnung bleibt durchgestrichen sichtbar.

Einen einzelnen Umsatz ohne Gegenstück verrechnet Haben nicht: Was Geld bewegt, wird zugeordnet oder [direkt gebucht](#direkt-buchen). Umsätze zwischen zwei eigenen Konten sind [Geldtransit](#vorschläge-ohne-rechnung-und-geldtransit).

## Grenzen

- FinTS ohne chipTAN optisch (Flickercode; wähle dafür chipTAN manuell). Kreditkarten ruft Haben nicht ab. Ohne Abruf kommen die Umsätze per Datei oder [von Hand](bank-von-hand.md).
- Bankkonten, Zahlungsdienstleister und Kursdifferenzen nur in Euro; Zeilen in anderen Währungen übernimmt Haben nicht und meldet sie. Ausnahmen sind der App Store ([Google Play und App Store](bank-zahlungsdienstleister.md#google-play-und-app-store)) und Amazon.co.uk, .pl und .se: Haben rechnet sie mit dem Umsatzsteuer-Umrechnungskurs in Euro um (Abschnitt „Amazon-Abrechnung“ in [Zahlungsdienstleister](bank-zahlungsdienstleister.md)).
- SumUp und andere Zahlungsdienstleister lassen sich anlegen, aber noch nicht importieren.
- Ein Sachkonto umbuchen, wenn das Konto schon gebucht hat, kann Haben nicht.
