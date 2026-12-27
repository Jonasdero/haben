---
title: "Belege bezahlen: SEPA-Datei, GiroCode, Verrechnen"
description: >-
  Eingangsrechnungen in Haben bezahlen: Geschäftskonto, privat oder Kasse, Überweisung per SEPA-Datei oder GiroCode, Skonto und Verrechnen ohne Zahlung.
---

# Belege bezahlen

Am Beleg legst du fest, wie er bezahlt wird. Für Belege über das Geschäftskonto erzeugt Haben eine SEPA-Datei oder einen GiroCode; überweisen musst du selbst.

| Weg | Wofür |
| --- | --- |
| [SEPA-Datei](#überweisen-sepa-datei) | Einen oder mehrere offene Belege, als Datei fürs Online-Banking |
| [GiroCode](#überweisen-per-girocode) | Einen Beleg mit der Banking-App bezahlen, etwa unterwegs |
| [Skonto](#skonto) | Abzug bei SEPA-Datei und GiroCode, wenn die E-Rechnung ihn anbietet |
| [Verrechnen](#verrechnen-ohne-zahlung) | Rechnung gegen Gutschrift desselben Lieferanten oder gegen [aufgeladenes Guthaben](#mit-einer-aufladung-verrechnen), ohne Geldfluss |

## Bezahlung

Unter **Bezahlung** am Beleg wählst du, wie er bezahlt wurde:

| Auswahl | Gegenkonto | Folge |
| --- | --- | --- |
| Über das Geschäftskonto (Zuordnung beim Bankabgleich) | Verbindlichkeiten | Der Beleg wird nach dem Buchen im [Bankabgleich](bank.md) als offener Posten angeboten, auch für eine [von Hand eingetragene](bank-von-hand.md) Abbuchung. |
| Privat bezahlt (Privateinlage) | Privateinlagen | Der Beleg ist damit erledigt und taucht im Bankabgleich nicht auf. |
| Vom Gesellschafter ausgelegt (nur GmbH, UG) | Gesellschafter-Verrechnungskonto (SKR03 0730, SKR04 3510) | Wie privat bezahlt; die GmbH schuldet dem Gesellschafter den Betrag. |
| Bar aus der Kasse (Zeile im Kassenbuch) | Kasse | Beim Buchen entsteht eine Zeile im [Kassenbuch](kasse.md). Reicht der Kassenbestand am Belegdatum nicht, lehnt Haben das Buchen ab. |

In der GbR fragt **Buchen** bei einem privat bezahlten Beleg und bei einem mit [Privatanteil](belege.md#privatanteil), welcher Gesellschafter ihn bezahlt hat bzw. den Anteil trägt. Einlage und Entnahme zählen dann bei ihm, in der [Feststellung](jahreserklaerung.md#feststellung-für-die-gbr) und im [Kapitalkonto](gbr-kapitalkonten.md#kapitalkonten-und-privatkonten); ein Storno folgt ihm.

Bei **Privat bezahlt (Privateinlage)** – in GmbH und UG **Vom Gesellschafter ausgelegt (Verrechnungskonto)** – steht darunter das optionale Feld **Bezahlt am**, vorbelegt mit dem Belegdatum, nicht davor und nicht nach heute; ein Tag in der Zukunft wird abgelehnt. Leer oder das Belegdatum bucht wie bisher.

Ein abweichender Tag bucht den Beleg am Belegdatum gegen Verbindlichkeiten (bei § 13b und Erwerb an dem Tag, an dem die Steuer entsteht) und die Zahlung an Privateinlagen – in GmbH und UG an das Gesellschafter-Verrechnungskonto (SKR03 0730, SKR04 3510) – an diesem Tag. In der EÜR (Einzelunternehmen, GbR) zählt die Ausgabe im Jahr der Zahlung (§ 11 Abs. 2 Satz 1 EStG).

Die Vorsteuer zählt im Monat des Belegdatums, soweit die Leistung bis dahin ausgeführt ist (§ 15 Abs. 1 Satz 1 Nr. 1 UStG), und mit abweichendem „Bezahlt am“ vor der Ausführung im Monat dieser Zahlung (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG). Liegt die Leistung danach, steht sie unter [Vorsteuer (Kz 66)](umsatzsteuer.md#vorsteuer-kz-66), greift § 13b, unter [§ 13b als Leistungsempfänger](umsatzsteuer.md#-13b-als-leistungsempfänger) (Vorsteuer in Kz 67). Das Feld gibt es nur bei dieser Zahlungsart; Pauschalen, Fahrten und Sacheinlagen haben keine Belegzahlung.

### Passende Bankumsätze vor dem Buchen

Steht die Zahlung schon auf dem Konto, zeigt Haben sie am ungebuchten Beleg unter **Bezahlung**: höchstens drei ganz offene Umsätze mit genau dem Betrag, mit Datum, Gegenüber, Konto, Abstand zum Belegdatum und Link zum Umsatz. Dabei stehen die Gründe aus dem [Bankabgleich](bank.md#vorschläge). Passt nur der Betrag, steht auch das da, denn bei kleinen Beträgen ist es oft Zufall.

- Der Hinweis folgt den Eingaben, auch vor dem Speichern. Von selbst bucht und ordnet Haben nichts zu.
- **Buchen und zuordnen** am Umsatz bucht den Beleg nach derselben Rückfrage wie **Buchen** und ordnet ihm den Umsatz zu, wie du es sonst danach im Bankabgleich machst. Ist der Umsatz inzwischen zugeordnet oder der Beleg geändert, ist nichts gebucht. In der GbR fehlt der Knopf bei Umsätzen auf einem privaten Konto; dort fragt der [Bankabgleich](bank.md) nach dem Gesellschafter.
- **Falsches Jahr:** Passt genau ein Umsatz, aber erst mit einem anderen Jahr im Belegdatum (Zahlung vom selben Tag bis 60 Tage danach), fragt Haben danach. **übernehmen** ändert das Belegdatum im Formular.
- **Privat oder bar bezahlt:** Der Hinweis erscheint nur, wenn außer Betrag und Datum noch Name, IBAN oder Rechnungsnummer passt, und nicht für Umsätze auf einem privaten Konto.
- Es fehlen Umsätze, die im Bankabgleich mindestens so gut zu einem gebuchten Beleg, einer Rechnung oder einer Voranmeldung passen oder einen gebuchten Beleg nennen und nicht diesen, dazu Dubletten, Geldtransit und Überweisungen auf dein Privatkonto. Teilzahlungen, Skonto, Sammelzahlungen und Belege in Fremdwährung zeigt erst der Bankabgleich.

### Zahlungen am gebuchten Beleg

Unter **Zahlungen** stehen an einem gebuchten, nicht stornierten Beleg, der über das Geschäftskonto oder bar bezahlt wird, seine Zahlungen mit Datum und Betrag, jede einzeln, auch Teilzahlungen und mehrere Umsätze zu einem Beleg:

- „Bank“ für eine Zuordnung im [Bankabgleich](bank.md); der Link öffnet den Umsatz, auch wenn er ganz zugeordnet ist.
- „bar“ mit der Nummer im [Kassenbuch](kasse.md).

Aufgehobene Zuordnungen erscheinen nicht. Bei einer Gutschrift steht die Erstattung mit Minus wie der Beleg. Ist ein Beleg über das Geschäftskonto offen, führt **Zahlung von Hand eintragen** zum [Umsatz von Hand](bank-von-hand.md#von-rechnung-oder-beleg-aus), schon zugeordnet.

## Überweisen (SEPA-Datei)

Unter **Überweisungen** (Menü **Ausgaben**) stellst du offene Belege zu einer SEPA-Datei zusammen, die du im Online-Banking hochlädst.

> [!NOTE]
> Haben bucht dabei nichts: Bezahlt ist ein Beleg erst, wenn der [Bankabgleich](bank.md#überweisungen-aus-haben) die Abbuchung zuordnet.

1. **Konto, von dem das Geld abgeht** (Auftraggeberkonto) wählen, eines der Bankkonten unter [Bank](bank.md#konten-und-verbindungen). Zahlungsdienstleister und Kreditkarten stehen nicht zur Wahl.
2. **Ausführungsdatum** setzen, frühestens heute.
3. Die Belege ankreuzen, einzeln oder mit **Alle auswählen**. Darunter stehen Anzahl und Summe.
4. **SEPA-Datei erzeugen**. Der Browser lädt die Datei `HABEN-….xml` herunter; unter **Erzeugte Dateien** bleibt sie zum erneuten Herunterladen.

In der Liste stehen alle gebuchten, nicht stornierten Belege mit Bezahlung über das Geschäftskonto, die noch offen sind, die älteste Fälligkeit zuerst. Teilweise bezahlte Belege erscheinen mit dem Rest.

| Angabe | Woher |
| --- | --- |
| Empfänger | Lieferant am Beleg |
| IBAN | Aus dem Kontakt des Lieferanten (als **Lieferant** aus den Kontakten gewählt), sonst die am Beleg bestätigte aus der E-Rechnung (BT-84); weichen beide ab, die [am Beleg entschiedene](#abweichende-iban-in-der-e-rechnung) |
| Betrag | Offener Betrag, mit Skonto abzüglich Skonto |
| Verwendungszweck | Rechnungsnummer des Lieferanten, ohne Nummer „Rechnung vom …“; mit Skonto zusätzlich „abzgl. 2,00 Prozent Skonto 4,31 EUR“ |
| Auftraggeber | Kontoinhaber aus den Firmendaten, sonst der Firmenname; die BIC nur, wenn die IBAN der Firmendaten das gewählte Konto ist |

Nicht überweisen kann Haben einen Beleg:

- ohne IBAN oder mit ungültiger IBAN: Trag sie im [Kontakt](kontakte.md) des Lieferanten ein und wähl ihn am Beleg,
- mit einer IBAN außerhalb des Europäischen Wirtschaftsraums (EU, Island, Liechtenstein, Norwegen): Solche Zahlungen gibst du direkt im Online-Banking ein,
- ohne Lieferant oder in Fremdwährung,
- solange über eine [abweichende IBAN in der E-Rechnung](#abweichende-iban-in-der-e-rechnung) nicht entschieden ist.

Der Grund steht in der Zeile, der Haken ist gesperrt.

### Vermerk am Beleg

- Für jede Überweisung steht am Beleg „Überweisung erzeugt am …“ mit Betrag, Ausführungsdatum und Referenz, in der Liste der Überweisungen zusätzlich die letzte.
- Die Datei lässt sich nicht ändern oder löschen; sie steht im [Änderungsprotokoll](buchhaltung.md#manipulationserkennung-hash-kette-und-siegel).
- Ob die Bank die Datei angenommen hat, weiß Haben nicht. Eine zweite Datei für denselben Beleg ist möglich; Haben warnt davor nur mit dem Vermerk.

<a id="die-datei"></a>

??? info "Format der Datei"

    pain.001.001.09 nach Anlage 3 des DFÜ-Abkommens der Deutschen Kreditwirtschaft, mit einer Überweisung je Beleg, die die Bank einzeln abbucht. Umlaute schreibt Haben aus (ä → ae), Namen kürzt es auf 70 Zeichen, den Verwendungszweck auf 140.

## Abweichende IBAN in der E-Rechnung

> [!WARNING]
> Eine geänderte Bankverbindung in einer Rechnung ist ein bekanntes Muster für Betrug: Jemand fängt die Rechnung ab und tauscht die IBAN aus.

Haben gleicht deshalb die IBAN einer E-Rechnung (ZUGFeRD oder XRechnung) mit der im Kontakt des Lieferanten ab, sobald der Kontakt am Beleg hängt. Das gilt für die SEPA-Datei und den GiroCode.

- **Abweichend:** Oben auf der Belegseite steht **Bankverbindung prüfen** mit beiden IBANs in Vierergruppen. Prüfe die Bankverbindung über einen bekannten Weg beim Lieferanten, nicht über Telefonnummer oder E-Mail aus dieser Rechnung. Nach dem Buchen entscheidest du (ein offener Beleg lässt sich noch löschen, deshalb erst dann):
    - **IBAN des Kontakts behalten**, oder
    - **IBAN der E-Rechnung nur für diesen Beleg**.

    Der Kontakt bleibt in beiden Fällen unverändert; die IBAN dort änderst du, wenn nötig, selbst im [Kontakt](kontakte.md). Die Belegseite zeigt danach, welche IBAN gilt, wer entschieden hat und wann. Eine spätere Entscheidung ersetzt die frühere.

- **Ohne Entscheidung** ist der Beleg unter **Überweisungen** nicht auswählbar; die Zeile führt mit **Zum Beleg** dorthin. Nach der Entscheidung geht die Überweisung an die gewählte IBAN, und die Zeile nennt die Entscheidung.
- **Neu entscheiden:** Die Entscheidung gilt nur für genau dieses Paar aus Kontakt- und Rechnungs-IBAN. Ändert sich die IBAN im Kontakt (oder steht ein anderer Kontakt am Beleg), ist neu zu entscheiden, ebenso an einer [Neuerfassung](belege.md#stornieren-und-neu-erfassen).
- **Kontakt ohne IBAN** (oder kein Kontakt am Beleg): Oben auf der Belegseite steht **IBAN aus der E-Rechnung, noch nicht bestätigt**. Sie gilt erst, wenn du sie nach dem Buchen mit **Übernehmen** für diesen Beleg bestätigst; bis dahin ist der Beleg gesperrt wie bei einer Abweichung. Mit **Auch im Kontakt des Lieferanten eintragen** kommt eine gültige IBAN zusätzlich in den Kontakt; eine vorhandene überschreibt Haben nie.

Jede Entscheidung steht im Änderungsprotokoll. Entscheiden kann nur der Inhaber; die [Steuerberatung](steuerberatung.md) sieht den Hinweis.

## Abweichende IBAN auf PDF oder Foto

Liest die [KI-Auslesung](belege.md#ki-auslesung) auf einem Beleg eine andere IBAN, als im Kontakt des Lieferanten steht, zeigt die Belegseite ebenfalls **Bankverbindung prüfen**, vor und nach dem Buchen: beide IBANs und, wenn die KI sie nennt, die Fundstelle, also die Textstelle auf dem Beleg. Nach [**Neu erfassen**](belege.md#stornieren-und-neu-erfassen) steht der Hinweis auch am neuen Beleg.

- **Nur ein Hinweis:** Die KI kann sich verlesen. Vergleiche die IBAN zuerst mit dem Beleg; steht sie wirklich so da, frag vor einer Überweisung beim Lieferanten über einen bekannten Weg nach, nicht über Telefonnummer oder E-Mail aus diesem Beleg. Verglichen wird mit der heutigen IBAN im Kontakt, auch an schon bezahlten Belegen und an Gutschriften.
- **Erst speichern:** Hast du den Kontakt gerade erst gewählt, drück vor dem Buchen **Speichern**. **Buchen und weiter** springt sonst zum nächsten offenen Beleg, ohne den Hinweis zu zeigen.
- **Keine Wirkung auf die Zahlung:** Zu entscheiden gibt es nichts, der Beleg bleibt unter **Überweisungen** auswählbar. SEPA-Datei und GiroCode gehen an die IBAN des Kontakts, und im Bankabgleich zählt die gelesene IBAN nicht.
- **Kein Hinweis** erscheint ohne Kontakt am gespeicherten Beleg, bei einem Kontakt ohne IBAN, ohne gelesene IBAN und wenn deren Prüfziffer nicht stimmt, etwa nach einem Lesefehler. Dann hat Haben die IBAN auf dem Beleg nicht verglichen.

Ein PDF oder Foto, das weder E-Rechnung ist noch mit KI ausgelesen wurde, gleicht Haben nicht ab.

## Skonto

Skonto bietet Haben nur an, wenn die E-Rechnung es in ihren Zahlungsbedingungen angibt (XRechnung, Regel BR-DE-18). Dann steht in der Liste der **Überweisungen** unter dem Lieferanten ein Haken **2,00 % Skonto bis … abziehen**.

- **Stufen:** Bei mehreren gilt die höchste, deren Frist am Ausführungsdatum noch läuft; die Frist zählt ab dem Rechnungsdatum.
- **Kein Haken** ohne Skontoangabe, bei schon teilweise bezahlten Belegen und dort, wo der Bankabgleich kein erhaltenes Skonto buchen kann (§ 13b, Privatanteil, Anlagegut).
- **Nach der Abbuchung** buchst du den Rest im Bankabgleich mit **Rest … als erhaltenes Skonto** aus ([Rest ausbuchen](bank.md#rest-ausbuchen-skonto-und-forderungsausfall)).

Die [Liquiditätsvorschau](liquiditaet.md#skonto) nimmt dieselben Stufen, wenn du dort „Verbindlichkeiten zum Skonto-Termin“ einschaltest.

## Überweisen per GiroCode

Einen einzelnen Beleg bezahlst du auch ohne Datei, etwa unterwegs vom Handy. Ist er gebucht, nicht storniert, über das Geschäftskonto zu bezahlen und noch offen, steht auf der Belegseite oben der Bereich **Zum Überweisen**, mit dem Betrag, wenn sich ein Code erzeugen lässt.

1. Bereich aufklappen: Er zeigt einen [GiroCode](rechnungen-zahlung.md#girocode) (EPC-QR-Code nach EPC069-12, Version 002, wie auf deinen Rechnungen) und darunter dieselben Angaben zum Gegenlesen.
2. Läuft eine [Skontofrist](#skonto), zwischen dem offenen Betrag (vorgewählt) und **Mit 2 % Skonto bis …** wählen; maßgeblich ist der heutige Tag. Der Verwendungszweck nennt dann den Abzug.
3. Code mit der Banking-App scannen: Sie liest Empfänger, IBAN, Betrag und Verwendungszweck. Prüfen und die Überweisung dort freigeben.
4. Nach der Abbuchung schlägt der [Bankabgleich](bank.md) den Beleg vor, über Betrag, Rechnungsnummer, IBAN und Name ([Vorschläge](bank.md#vorschläge)); einen Skonto-Rest buchst du dort als erhaltenes Skonto aus ([Rest ausbuchen](bank.md#rest-ausbuchen-skonto-und-forderungsausfall)).

Empfänger, IBAN, Betrag und Verwendungszweck sind dieselben wie in der [SEPA-Datei](#überweisen-sepa-datei), auch mit ausgeschriebenen Umlauten. Haben bucht und vermerkt dabei nichts, denn ob du wirklich überweist, weiß es nicht. Den Bereich sieht nur der Inhaber, nicht die [Steuerberatung](steuerberatung.md).

Kann Haben aus dem Beleg keine Überweisung machen, steht im Bereich statt des Codes derselbe Grund wie unter [**Überweisungen**](#überweisen-sepa-datei):

- Fehlt jede IBAN oder ist die im Kontakt ungültig, führt **Zum Kontakt** dorthin, wenn am Beleg ein Kontakt gewählt ist.
- Weicht die IBAN der E-Rechnung vom Kontakt ab oder ist sie noch nicht bestätigt, entscheidest du am Beleg ([Abweichende IBAN in der E-Rechnung](#abweichende-iban-in-der-e-rechnung)).

## Verrechnen ohne Zahlung

Manche Rechnungen werden nie bezahlt, sondern gegen eine Gutschrift des Lieferanten aufgerechnet. Typisch sind Abschläge und Jahresabrechnungen: Der Versorger schreibt ein Guthaben gut und verrechnet es in den Folgemonaten, abgebucht wird nichts mehr. Bis dahin blieben Rechnung und Gutschrift offen.

Auf der Belegseite eines gebuchten Belegs steht dafür unter **Verrechnung**, wie viel noch offen ist, und der Knopf **Mit einem Beleg verrechnen**. Dort wählst du:

- **Gegenbeleg:** die Gutschrift desselben Lieferanten.
- **Betrag:** vorgeschlagen wird der kleinere der beiden offenen Beträge. Bei Teilverrechnung bleibt der Rest offen und lässt sich später mit einer weiteren Rechnung ausgleichen.
- **Tag der Aufrechnung** und **Grund**, beide Pflicht, weil die Verrechnung steuerlich an diesem Tag wirkt. Das Datum darf nicht vor dem jüngeren der beiden Belege liegen und nicht in der Zukunft; vorbelegt ist heute.

Haben verrechnet nur, was zusammenpasst:

- Beide Belege sind gebucht, laufen über die Bank und sind nicht storniert.
- Sie gehören demselben Lieferanten und zeigen in verschiedene Richtungen, also eine Rechnung und eine Gutschrift.
- Der Betrag überschreitet keinen der beiden offenen Reste.

Danach:

- **Kein Geld bewegt sich:** Es entsteht kein Bankumsatz, kein Kassenstand ändert sich, und die Buchungen beider Belege bleiben, wie sie sind.
- **Beide Belege sind erledigt;** die Verrechnung steht bei beiden mit Datum, Gegenbeleg und Grund.
- **In den Auswertungen** zählt die Verrechnung wie eine Zahlung am Tag der Aufrechnung. In der EÜR fließen der Aufwand der Rechnung und die Minderung aus der Gutschrift in den Zeitraum, in dem aufgerechnet wird, nicht in den des Rechnungsdatums.

**Aufheben** setzt eine Verrechnung zurück, wie bei den Ausbuchungen mit einer Gegenzeile, damit die Spur erhalten bleibt. Dabei gibst du den Tag der Aufhebung an: Die Gegenzeile wirkt an diesem Tag, nicht rückwirkend auf den Tag der Verrechnung. Ein bereits gemeldetes Jahr bleibt damit unverändert.

??? info "Rechtsgrundlage und Buchung"

    Die Aufrechnung mit einer fälligen Gegenforderung ist eine Leistung im Sinne des § 11 Abs. 2 EStG (H 11 EStH „Aufrechnung“, BFH vom 19.04.1977, BStBl II S. 601). Gebucht wird je Beleg Verbindlichkeiten gegen das Verrechnungskonto (SKR03 1590, SKR04 1370), zusammen steht es auf null.

Im Monat der Aufrechnung wirkt der verrechnete Anteil auch auf geparkte Steuer:

- **Gutschrift mit Erstattet bereits Bezahltes:** Die Vorsteuer mindert sich (§ 17 Abs. 1 Satz 2 UStG, [Gutschrift für schon Bezahltes](belege.md#gutschrift-für-schon-bezahltes)).
- **Rechnung mit Leistung nach dem Belegdatum:** Die Vorsteuer wird abziehbar ([Vorsteuer (Kz 66)](umsatzsteuer.md#vorsteuer-kz-66)).
- **§ 13b aus dem EU-Ausland mit Leistung nach dem Belegmonat:** Die Steuer entsteht ([§ 13b als Leistungsempfänger](umsatzsteuer.md#-13b-als-leistungsempfänger)).

### Mit einer Aufladung verrechnen

Hast du beim Anbieter [Guthaben aufgeladen](bank.md#aufladung-eines-guthabens), verbraucht seine spätere Rechnung dieses Guthaben. Du buchst sie als Beleg mit der Bezahlung **Über das Geschäftskonto**. Danach klickst du auf der Belegseite unter **Verrechnung** auf **Mit einer Aufladung verrechnen**; gibt es auch eine Gutschrift des Lieferanten, heißt der Knopf **Mit Beleg oder Aufladung verrechnen**.

- **Aufladung** (mit Gutschrift **Verrechnen mit**): jede als „Aufladung Guthaben“ gebuchte Zahlung mit übrigem Guthaben, die anderer Anbieter in einer eigenen Gruppe.
- **Betrag:** höchstens, was am Beleg offen und von der Aufladung übrig ist. Reicht das Guthaben nicht, verrechnest du den Rest mit einer weiteren Aufladung oder ordnest ihm eine Zahlung zu.
- **Tag der Aufrechnung:** vorbelegt ist der spätere Tag von Beleg und Aufladung. Früher geht nicht, in der Zukunft auch nicht; nach einer Aufhebung beginnt es mit deren Tag. Ist die EÜR für dieses Jahr schon abgegeben, wähle einen Tag im laufenden Jahr.
- **Grund:** hier optional.

Der Aufwand zählt damit einmal, im Jahr der Aufladung, auch wenn die Rechnung erst im nächsten Jahr kommt. Trägt der Beleg einen [Privatanteil](belege.md#privatanteil), steht im Jahr der Aufladung trotzdem der volle Betrag; gekürzt wird erst mit der Verrechnung. Die Vorsteuer kommt aus der Rechnung, ebenso die Kostenstelle; bis dahin steht die Aufladung unter **Ohne Kostenstelle**. **Aufheben** geht wie oben; die Aufladung aufheben oder den Beleg stornieren kannst du erst danach. Wie viel Guthaben bleibt, zeigt der [Kontakt des Anbieters](kontakte.md#restguthaben-beim-anbieter).

Nicht möglich ist das für Belege mit einem Anlagegut, auch mit Hardware bis 800 € (GWG), weil ihre Kosten nicht mit der Zahlung zählen, und wenn du bilanzierst (GmbH, UG, [Einzelunternehmen mit Bilanz](einzelunternehmen-bilanz.md)).

??? info "Rechtsgrundlage und Buchung"

    Gebucht wird Verbindlichkeiten (SKR03 1600, SKR04 3300) an das Aufwandskonto der Aufladung, brutto und ohne Umsatzsteuer. Abgeflossen ist die Ausgabe mit der Aufladung (§ 11 Abs. 2 Satz 1 EStG), die Rechnung ändert daran nichts. Bei einem Anlagegut gilt § 4 Abs. 3 Satz 3 EStG, bei einem geringwertigen mit § 6 Abs. 2 Satz 1 EStG.

    Beispiel SKR03: Aufladung 90,00 € im Dezember, Rechnung über 30,00 € (25,21 € und 4,79 € Umsatzsteuer) im Januar. Im Dezember stehen 90,00 € auf 4920 Telefon. Im Januar kommen 25,21 € dazu und gehen 30,00 € ab, es bleiben −4,79 €. Dazu kommen 4,79 € Vorsteuer: In der EÜR des neuen Jahres ergibt das zusammen 0,00 €.
