import { formatEuro, MAX_AUTOMATIC_RETURN_FEE, RECHTSFORMEN } from "@haben/core";
import { abschnitt, angabenAbsaetze, fehlendeAngaben, type VerfahrensdokuAbschnitt } from "@speicherstadt/gobd-kern/verfahrensdoku";
import { ROLLEN_LABEL, isRolle } from "../../../lib/rollen.ts";
import { KASSE_FELD } from "../../../lib/verfahrensdoku-felder.ts";
import type { ProcedureDetails } from "./angaben.ts";
import { AUTO_ZUORDNUNG_ACTOR } from "../bank/index.ts";
import type { InstanzStand } from "./stand.ts";

/**
 * Abschnitte der Verfahrensdokumentation, die nur Haben betreffen: allgemeine Beschreibung, Anwenderdokumentation und
 * Betriebsdokumentation (GoBD, BMF-Schreiben vom 28.11.2019, Rz. 153). Den Teil zur Unveränderbarkeit liefert der
 * GoBD-Kern (kernAbschnitt). Der Text ist Deutsch, weil er für die deutsche Finanzverwaltung ist.
 */

const zeitFormat = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" });
const tagFormat = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium" });
export const zeit = (d: Date | string) => zeitFormat.format(new Date(d));
export const tag = (d: Date | string) => tagFormat.format(new Date(d));

const VERSTEUERUNG = {
  ist: "Ist-Versteuerung: Umsatzsteuer nach vereinnahmten Entgelten (§ 20 UStG)",
  soll: "Soll-Versteuerung: Umsatzsteuer nach vereinbarten Entgelten (§ 16 Abs. 1 UStG)",
} as const;

const ZWECK: Record<string, string> = {
  geschaeft: "Geschäftskonto",
  steuer: "Steuerkonto",
  ruecklage: "Rücklage",
  privat: "privates Konto",
  kreditkarte: "Kreditkarte",
  zahlungsdienstleister: "Zahlungsdienstleister",
};

export function allgemein(s: InstanzStand, angaben: ProcedureDetails): VerfahrensdokuAbschnitt {
  const c = s.company;
  const anschrift = c?.strasse && c.ort ? `${c.strasse}, ${c.plz} ${c.ort}`.replace(/\s+/g, " ") : "";
  const betrieb = angabenAbsaetze(angaben, ["verantwortlich", "aufbewahrungsort"]);
  return abschnitt("1. Allgemeine Beschreibung", {
    absaetze: [
      `${c?.name || "Der Betrieb"} führt Bücher und Aufzeichnungen elektronisch mit Haben ${s.version}, einer selbst betriebenen Buchhaltung: Rechnungen und Angebote, Belege, Bankabgleich, Journal, Umsatzsteuer und Jahresabschluss. Diese Verfahrensdokumentation beschreibt das Verfahren in Haben; andere Programme des Betriebs gehören in die Ergänzungen. Haben erzeugt sie aus dem Stand dieser Instanz und den Angaben zum Betrieb; die Anwenderdokumentation steht unter https://haben.app/.`,
      c ? `Rechtsform: ${RECHTSFORMEN[c.rechtsform]}` : "",
      anschrift ? `Anschrift: ${anschrift}` : "",
      c ? `Kontenrahmen: ${c.kontenrahmen} (DATEV). ${VERSTEUERUNG[c.versteuerung]}.` : "",
      c?.kleinunternehmer ? "Der Betrieb ist Kleinunternehmer nach § 19 UStG: Rechnungen ohne Umsatzsteuer, keine Voranmeldung." : "",
      ...betrieb.absaetze,
    ],
    luecken: [...fehlendeAngaben({ firma: c?.name ?? "", anschrift }, ["firma", "anschrift"]).map((l) => `${l} (Einstellungen › Firma)`), ...betrieb.luecken],
  });
}

function nummernkreis(name: string, format: string, laufend: boolean, jeKunde: boolean, monatlich = false): string {
  const kreis = jeKunde ? ", jeder Kunde hat einen eigenen Zähler; Storno und Korrektur zählen im Kreis, den die Einstellung beim Festschreiben ergibt" : "";
  const neustart = monatlich
    ? "der Zähler beginnt jeden Monat neu"
    : laufend
      ? "der Zähler läuft über den Jahreswechsel weiter"
      : "der Zähler beginnt jedes Jahr bei 1";
  return `${name}: Format „${format}“, ${neustart}${kreis}`;
}

function bank(s: InstanzStand): string[] {
  if (s.bankkonten.length === 0) return ["Es ist kein Bankkonto angelegt."];
  return [
    "Kontoumsätze kommen aus importierten Kontoauszugsdateien (deren SHA-256 Haben festhält) oder aus dem Kontoabruf über Enable Banking, FinTS oder die Vivid Business API und sind ab dem Import unveränderlich. Jeder Umsatz wird einer Rechnung, einem Beleg oder einer Buchung ohne Beleg zugeordnet; aufgehobene Zuordnungen bleiben als Gegenzeile erhalten.",
    "Kontoauszüge können zusätzlich als Datei zu ihren Umsätzen hochgeladen werden; festgeschrieben sind sie samt Datei und Umsätzen gesperrt und versiegelt, ein Fehler wird nur durch Storno aufgehoben.",
    s.bankabruf.length || s.fintsabruf.length || s.vividabruf.length ? "" : "Ein Kontoabruf über Enable Banking, FinTS oder Vivid ist nicht eingerichtet.",
    automatischeZuordnung(s),
    automatischeRuecklastschriften(s),
    automatischeUmbuchungen(s),
    automatischeGebuehren(s),
  ];
}

/** „Auf dem Konto …“ der Konten, an denen diese Automatik eingeschaltet ist; ein stillgelegtes bucht nichts mehr ohne Klick */
function kontenMitAutomatik(
  s: InstanzStand,
  einstellung: "autoAllocationEnabled" | "autoTransferEnabled" | "autoFeeBookingEnabled",
  gilt: (konto: InstanzStand["bankkonten"][number]) => boolean = () => true,
): string | null {
  const konten = s.bankkonten.filter((k) => k[einstellung] && !k.closedOn && gilt(k)).map((k) => `„${k.name}“`);
  if (konten.length === 0) return null;
  return konten.length === 1 ? `Auf dem Konto ${konten[0]}` : `Auf den Konten ${konten.join(", ")}`;
}

/** Buchen der Umbuchungen ohne Klick (auto-geldtransit.ts); ein einzelnes Konto mit dem Haken bucht nichts */
function automatischeUmbuchungen(s: InstanzStand): string {
  if (s.bankkonten.filter((k) => k.autoTransferEnabled && !k.closedOn).length < 2) return "";
  const wo = kontenMitAutomatik(s, "autoTransferEnabled")!;
  return `${wo} bucht Haben Umbuchungen untereinander ohne Klick als Geldtransit: nur wenn ein Abgang und ein Zugang in Euro über denselben Betrag höchstens fünf Tage auseinander liegen, jede Seite die IBAN des anderen Kontos nennt, beide ganz offen sind und noch nie zugeordnet waren und weder ein weiterer Umsatz als Gegenbuchung noch eine offene Rechnung oder ein offener Beleg in Frage kommt. Das prüft Haben unmittelbar vor der Buchung noch einmal. Gebucht werden beide Seiten wie beim Bestätigen von Hand. Ein offener Dublettenverdacht, ein ungeklärter Konflikt aus dem Bankabruf, ein Umsatz einer externen Quelle über die REST-API und ein schon gemeldeter Zeitraum einer der beiden Seiten (gesendete oder vermerkte Voranmeldung, gesendete oder vermerkte Jahreserklärung) verhindern die Buchung; einen gemeldeten Zeitraum meldet die Überwachung. Liegt eine Seite in einem abgeschlossenen Jahr oder vor der Eröffnung, bleibt das Paar ohne Meldung offen, denn dorthin lässt sich auch von Hand nichts buchen. Im Änderungsprotokoll stehen beide Zuordnungen unter dem Akteur „${AUTO_ZUORDNUNG_ACTOR}“, in der Liste der Umsätze als „automatisch zugeordnet“, und sie lassen sich einzeln aufheben; danach bucht Haben denselben Umsatz nicht erneut.`;
}

/** Buchen der PayPal-Gebühren ohne Klick (auto-gebuehren.ts) */
function automatischeGebuehren(s: InstanzStand): string {
  const wo = kontenMitAutomatik(s, "autoFeeBookingEnabled");
  if (!wo) return "";
  return `${wo} bucht Haben die Gebühren ohne Klick auf die Nebenkosten des Geldverkehrs, ohne Umsatzsteuer: nur das Gebührenfeld einer Transaktion aus dem Abruf über die PayPal-API, auch eine erstattete Gebühr als Minderung, nicht aber eigenständige Gebührenzeilen und nicht Umsätze, die nur aus einer Datei stammen. Ein offener Dublettenverdacht, ein ungeklärter Konflikt des Abrufs und ein schon gemeldeter Zeitraum (gesendete oder vermerkte Voranmeldung, gesendete oder vermerkte Jahreserklärung, abgeschlossenes Jahr) verhindern die Buchung; eine Gebühr in einem gemeldeten Zeitraum meldet die Überwachung. Im Änderungsprotokoll steht sie unter dem Akteur „${AUTO_ZUORDNUNG_ACTOR}“, in der Liste der Umsätze als „automatisch zugeordnet“, und sie lässt sich aufheben; danach bucht Haben denselben Umsatz nicht erneut.`;
}

/** Die Zuordnung ohne Klick ist ein automatisiertes Verfahren und gehört deshalb mit Regel und Kontrolle in die Dokumentation */
function automatischeZuordnung(s: InstanzStand): string {
  const wo = kontenMitAutomatik(s, "autoAllocationEnabled");
  if (!wo) return "";
  const beimDienstleister = s.bankkonten.some((k) => k.autoAllocationEnabled && !k.closedOn && k.purpose === "zahlungsdienstleister")
    ? " Am Konto eines Zahlungsdienstleisters ordnet Haben so nur Zahlungen von Kunden zu, mit dem vollen Betrag des Umsatzes; eine getrennt gelieferte Gebühr bleibt dabei ein eigener Umsatz. Dort nennt der Umsatz die Rechnung auch mit ihrer ganzen Bestellnummer (Bestellnummer des Kunden, eigene Auftragsnummer oder externe Referenz, ab fünf Buchstaben oder Ziffern, darunter eine Ziffer), sofern diese an keiner anderen festgeschriebenen, nicht stornierten Rechnung steht und nicht deren Nummer ist. Eine Rechnungsnummer nur aus Ziffern zählt dort nur, wenn der Text sie als Rechnung nennt, sie allein in einem Feld steht oder ein Feld mit ihr beginnt, dann genau so geschrieben und nur, wenn sie Trennzeichen hat. Erstattungen, Rückbuchungen, Auszahlungen, von Hand eingetragene Umsätze und die von Haben aus GBP, PLN oder SEK umgerechneten Verkäufe bei Amazon bucht dieses Verfahren nicht."
    : "";
  return `${wo} ordnet Haben eindeutige Zahlungseingänge ohne Klick ihrer Ausgangsrechnung zu: nur wenn ein Zahlungseingang in Euro genau den offenen Betrag einer festgeschriebenen Rechnung in Euro trifft, der Umsatz die Rechnung nennt (ihre ganze Nummer oder den Verwendungszweck der Rechnung im Verwendungszweck des Umsatzes, ohne Buchstaben oder Ziffern direkt davor oder danach, oder die Referenz einer Lastschrift aus Haben) und kein anderer offener Posten in Frage kommt, ohne Skonto und ohne Teilzahlung. Der Verwendungszweck der Rechnung zählt nur ab acht Buchstaben oder Ziffern und wenn ihn keine andere offene Rechnung trägt. Die Rechnungsnummer zählt nicht, wenn sie dort zu etwas anderem gehört: wenn mit Binde- oder Unterstrich ein Kürzel oder Wort davor hängt, das nicht für eine Rechnung steht („AN-2026-001“ für die Rechnung 2026-001, „AN-2026-1001“ für die Rechnung 1001), oder wenn direkt vor einer Nummer ohne Buchstaben ein Wort für etwas anderes steht, auch mit „Nr.“ oder mit Ziffern dazwischen, die mit Binde- oder Unterstrich an der Nummer hängen. Das sind Angebot, Kostenvoranschlag, Auftrag, Auftragsbestätigung, Bestellung, Lieferschein, Vertrag und Projekt, auch am Ende eines längeren Worts außer Dauerauftrag, Zahlungsauftrag und Überweisungsauftrag, dazu Kunde und Kundennummer, die Kürzel AN, Ang., KVA, AB, Auftr., Auftragsbest., Best., LS, PO und Kd. und auf Englisch quote, quotation, offer, order, order confirmation, delivery note, project, contract und customer. Andere Wörter davor halten die Buchung nicht auf, und nennt der Text die Nummer mehrmals, reicht eine Stelle, an der sie zählt („Rechnung 2026-001 zu Angebot AN-2026-001“). Hat dasselbe Konto die Zahlung schon zurückgebucht, bleibt sie ein Vorschlag. Das nimmt Haben an bei einem Abgang über denselben Betrag am selben Tag oder später, bei einer Rückgabe durch die Bank auch über mehr, der die Rechnung nennt, sich laut Abruf auf diese Zahlung bezieht oder an denselben Zahler geht, solange er nicht zugeordnet ist und keine andere Rechnung nennt. Von zwei offenen Zahlungen derselben Rechnung zählt die ältere, auch auf einem anderen Konto; darf nur eine Person sie zuordnen, bleiben beide Vorschläge. Ging eine der beiden als Erstattung zurück, zählt die erste, nach einer Rücklastschrift keine.${beimDienstleister} Liegt sein Buchungstag in einem schon gemeldeten Zeitraum (gesendete oder vermerkte Voranmeldung, gesendete oder vermerkte Jahreserklärung, abgeschlossenes Jahr), bleibt der Umsatz ein Vorschlag, und die Überwachung meldet ihn. Gebucht wird wie beim Bestätigen von Hand, nur hinterlegt Haben dabei die IBAN des Zahlers nicht am Kontakt; im Änderungsprotokoll steht die Zuordnung unter dem Akteur „${AUTO_ZUORDNUNG_ACTOR}“, in der Liste der Umsätze als „automatisch zugeordnet“, und sie lässt sich aufheben. Auf einem stillgelegten Konto ordnet Haben nichts mehr ohne Klick zu. Umsätze, die eine externe Quelle über die REST-API geliefert hat, bucht Haben nie ohne Klick, denn das Recht „bank:importieren“ liefert nur. Alle anderen Zahlungseingänge bleiben Vorschläge, die eine Person bestätigt.`;
}

/** Buchen der Rücklastschriften ohne Klick (auto-ruecklastschrift.ts), am selben Haken wie die Zahlungseingänge */
function automatischeRuecklastschriften(s: InstanzStand): string {
  const wo = kontenMitAutomatik(s, "autoAllocationEnabled", (k) => k.purpose !== "zahlungsdienstleister");
  if (!wo) return "";
  return `Rücklastschriften bucht Haben ${wo.replace(/^A/, "a")} ebenfalls ohne Klick: nur wenn ein noch nie zugeordneter Abgang in Euro laut Buchungstext der Bank, einem Rückgabegrund (etwa AM04) oder einem Rückgabewort neben der Referenz eine Rückgabe und laut Buchungstext keine Überweisung ist und genau eine Lastschrift aus Haben nennt, mit ihrer Referenz oder mit „Rechnung“ und der ganzen Rechnungsnummer (die Mandatsreferenz allein reicht nicht), wenn er nicht vor ihrem Einzug gebucht ist und weder eine fremde IBAN noch eine andere Referenz trägt, wenn ihre Gutschrift auf die Rechnung gebucht ist (erkannt an ihrer Referenz oder an der Summe ihres Sammlers mit mehreren Rechnungen) und kein anderer Eingang, der nicht auf Rechnungen gebucht ist, diese Gutschrift sein kann, und wenn über die Lastschrift hinaus höchstens ${formatEuro(MAX_AUTOMATIC_RETURN_FEE)} abgehen. Gebucht wird wie von Hand als negative Zahlung auf die Rechnung, die damit wieder offen ist, und das Entgelt als Nebenkosten des Geldverkehrs. Kann ein zweiter offener Abgang dieselbe Lastschrift meinen, auch auf einem anderen Bankkonto, besteht ein Dublettenverdacht oder hat eine externe Quelle über die REST-API den Umsatz geliefert, entscheidet eine Person, ebenso in einem schon gemeldeten Zeitraum; diesen meldet die Überwachung. Im Änderungsprotokoll steht die Buchung unter dem Akteur „${AUTO_ZUORDNUNG_ACTOR}“, in der Liste der Umsätze als „automatisch zugeordnet“, und sie lässt sich aufheben; danach bucht Haben denselben Umsatz nicht erneut.`;
}

/** Was Haben selbst tut, dahinter die Angabe des Betriebs zu Führung, Zählung und Differenzen oder ihre Lücke (#3378) */
function kasse(s: InstanzStand, angaben: ProcedureDetails): { absaetze: string[]; luecken: string[] } {
  if (!s.kasse) return { absaetze: [], luecken: [] };
  const kassenbuch = [
    "Das Kassenbuch führt der Betrieb in Haben: Jede Einnahme, Ausgabe, Einlage und Entnahme und jeder Geldtransit bekommt beim Eintragen eine fortlaufende Nummer, wird sofort gebucht und ist damit festgeschrieben.",
    "Einen bar bezahlten Beleg trägt Haben beim Buchen des Belegs ein.",
    "Das Kassenbuch nennt neben dem Datum der Bewegung den Tag der Erfassung, so bleibt ein späterer Eintrag erkennbar (GoBD Rz. 85).",
    s.kasse.uebernommen ? "Bei Kassenbewegungen aus einem früheren Programm ist das der Tag der Übernahme." : "",
    "Zu Einlage, Entnahme und Geldtransit lassen sich Belege anhängen, etwa ein unterschriebener Eigenbeleg; Haben speichert sie mit Prüfsumme, ersetzen oder löschen lassen sie sich nicht.",
    "Ein Storno ist eine Gegenzeile mit eigener Nummer. Eine Zeile, mit der der Bestand am Ende eines Tages negativ würde, lehnt Haben ab.",
    "Eine in Haben gezählte Kasse speichert Haben als Zählprotokoll mit Stückelung, Zeitpunkt, Person und dem Bestand laut Kassenbuch; ändern oder löschen lässt es sich nicht. Die Differenz weist Haben nur aus, eine Buchung entsteht daraus nicht.",
  ]
    .filter(Boolean)
    .join(" ");
  const angabe = angaben.kasse?.trim();
  return angabe ? { absaetze: [kassenbuch, `${KASSE_FELD.label}: ${angabe}`], luecken: [] } : { absaetze: [kassenbuch], luecken: [KASSE_FELD.luecke] };
}

function elster(s: InstanzStand): string {
  const gesendet = s.voranmeldungenGesendet ? ` Bisher sind ${s.voranmeldungenGesendet} Voranmeldungen gesendet oder als außerhalb abgegeben vermerkt.` : "";
  if (s.company?.kleinunternehmer) return `Als Kleinunternehmer gibt der Betrieb keine Voranmeldung ab.${gesendet}`;
  return s.elster
    ? `Voranmeldungen übermittelt Haben mit ERiC, der Bibliothek der Finanzverwaltung, in einem eigenen Prozess an ELSTER; Protokoll und gesendetes XML bleiben gespeichert, eine gesendete Voranmeldung ist gesperrt. Ein ELSTER-Zertifikat ist hinterlegt${s.elster.validUntil ? `, gültig bis ${tag(s.elster.validUntil)}` : ""}.${gesendet}`
    : `Es ist kein ELSTER-Zertifikat hinterlegt; Voranmeldungen gibt der Betrieb außerhalb von Haben ab und vermerkt sie mit dem Übermittlungsprotokoll.${gesendet}`;
}

/** Bewirtungsbeleg (#4055): Der Ablauf gehört in die Verfahrensdokumentation (BMF vom 19.11.2025, BStBl I S. 1938, Rn. 22) */
const BEWIRTUNG =
  "Zu Belegen der Bewirtung von Geschäftspartnern lassen sich Anlass, Teilnehmer, Ort und Tag eintragen; die Höhe folgt aus den Positionen. Beim Bestätigen hält Haben das Benutzerkonto und den Zeitpunkt fest. Jede Änderung ist eine neue Fassung, frühere lassen sich weder ändern noch löschen; das gilt auch für Angaben, die nach dem Buchen ergänzt werden. Der Bewirtungsbeleg als PDF fügt Angaben und Rechnung zusammen und entsteht bei jedem Abruf aus der jüngsten Fassung; das Original der Rechnung bleibt unverändert gespeichert.";

export function anwender(s: InstanzStand, angaben: ProcedureDetails): VerfahrensdokuAbschnitt {
  const c = s.company;
  const papier = angabenAbsaetze(angaben, ["papierbelege"]);
  const kassenfuehrung = kasse(s, angaben);
  return abschnitt("2. Anwenderdokumentation: Erfassung und Verarbeitung", {
    absaetze: [
      "Rechnungen bekommen ihre Nummer beim Festschreiben aus einem fortlaufenden Nummernkreis; danach sind sie mit PDF und E-Rechnung versiegelt, eine Korrektur ist ein Storno oder eine neue Rechnung. Belege werden hochgeladen und unverändert gespeichert, im Datensatz mit ihrem SHA-256; beim Buchen werden sie festgeschrieben. Buchungen entstehen aus Rechnungen, Belegen, Bankumsätzen, Kasse und Anlagen nach dem gewählten Kontenrahmen; eine festgeschriebene Buchung wird nur durch eine Gegenbuchung korrigiert.",
      BEWIRTUNG,
      s.postfach
        ? `Belege kommen außerdem aus dem Postfach ${s.postfach.username} auf ${s.postfach.host} (Ordner ${s.postfach.folder}); jede abgerufene Mail wird nur einmal übernommen.${s.postfach.outboundFolder ? ` Aus dem Ordner ${s.postfach.outboundFolder} holt Haben Ausgangsrechnungen eines Fremdsystems als PDF; gebucht werden sie erst, wenn die Angaben geprüft und bestätigt sind.` : ""}`
        : "",
      s.ablage
        ? `Festgeschriebene Rechnungen schickt Haben seit ${tag(s.ablage.since)} zusätzlich als Kopie an das Dokumentenarchiv unter ${s.ablage.origin}; das Original bleibt in Haben, jede Übertragung steht mit Zeitpunkt und Ergebnis an der Rechnung.`
        : "",
      ...papier.absaetze,
      ...bank(s),
      ...kassenfuehrung.absaetze,
      elster(s),
      c?.datevBeraterNr && c.datevMandantNr
        ? `Für die Steuerberatung erzeugt Haben den DATEV-Buchungsstapel (Beraternummer ${c.datevBeraterNr}, Mandantennummer ${c.datevMandantNr}).`
        : "Ein DATEV-Export ist nicht eingerichtet (Berater- und Mandantennummer fehlen).",
      "Das Jahresarchiv (Einstellungen › Export) enthält alle Rechnungen, Belege, Buchungen, Bankumsätze und Voranmeldungen eines Jahres mit den Originaldateien, dazu das Änderungsprotokoll, den Prüfwert, die eingesetzten Versionen und die aktuelle Fassung dieser Verfahrensdokumentation.",
    ],
    liste: [
      ...(c
        ? [
            nummernkreis("Rechnungsnummern", c.invoiceNumberFormat, c.invoiceCounterRunning, c.invoiceCounterPerCustomer, c.invoiceCounterMonthly),
            nummernkreis("Angebotsnummern", c.quoteNumberFormat, c.quoteCounterRunning, c.quoteCounterPerCustomer, c.quoteCounterMonthly),
            nummernkreis(
              "Nummern der Auftragsbestätigungen",
              c.orderConfirmationNumberFormat,
              c.orderConfirmationCounterRunning,
              false,
              c.orderConfirmationCounterMonthly,
            ),
            nummernkreis("Lieferscheinnummern", c.deliveryNoteNumberFormat, c.deliveryNoteCounterRunning, false, c.deliveryNoteCounterMonthly),
            c.customerNumberFormat ? `Kundennummern: Format „${c.customerNumberFormat}“, fortlaufend ohne Jahr` : "Kundennummern: von Hand",
          ]
        : []),
      ...s.bankkonten.map((k) => `Bankkonto „${k.name}“ (${ZWECK[k.purpose] ?? k.purpose})`),
      ...s.bankabruf.map(
        (b) =>
          `Kontoabruf über Enable Banking bei ${b.aspspName}: ${b.status}${b.validUntil ? `, Zustimmung bis ${tag(b.validUntil)}` : ""}${b.lastSyncAt ? `, zuletzt abgerufen ${zeit(b.lastSyncAt)}` : ""}`,
      ),
      ...s.fintsabruf.map(
        (b) =>
          `Kontoabruf über FinTS bei ${b.bankName}: ${b.status === "tan" ? "wartet auf TAN" : b.status}${b.lastSyncAt ? `, zuletzt abgerufen ${zeit(b.lastSyncAt)}` : ""}`,
      ),
      ...s.vividabruf.map((b) => `Kontoabruf über die Vivid Business API: ${b.status}${b.lastSyncAt ? `, zuletzt abgerufen ${zeit(b.lastSyncAt)}` : ""}`),
    ],
    luecken: [...papier.luecken, ...kassenfuehrung.luecken],
  });
}

const rolle = (r: string | null) => (r && isRolle(r) ? ROLLEN_LABEL[r] : "ohne Rolle");

/**
 * Rechte eines Tokens; das Recht zum Festschreiben gilt nur für die eine Quelle, die beim Anlegen gewählt wurde (#1918),
 * und für unbezahlte Entwürfe nur mit dem Schalter dafür; wo dessen Freigabe protokolliert ist, steht dabei. Die Rechte zum
 * Mahnen (#3562) und zum Festschreiben von Lieferscheinen (#3646) gelten ebenso nur für die Quelle.
 */
const tokenRechte = (t: InstanzStand["tokens"][number]) =>
  t.scopes
    .map((scope) =>
      scope === "rechnungen:festschreiben" && t.finalizeSource
        ? `${scope} (nur Entwürfe der Quelle „${t.finalizeSource}“, ${t.finalizeUnpaid ? "auch unbezahlte, Freigabe im Änderungsprotokoll als „unbezahlt-freigegeben“" : "nur „Bereits bezahlt“"})`
        : scope === "rechnungen:mahnen" && t.finalizeSource
          ? `${scope} (nur Rechnungen der Quelle „${t.finalizeSource}“)`
          : scope === "lieferscheine:festschreiben" && t.finalizeSource
            ? `${scope} (nur Lieferscheine der Quelle „${t.finalizeSource}“, die zu einer Rechnung gehören, ohne Buchung)`
            : scope,
    )
    .join(", ");

export function zugaenge(s: InstanzStand): VerfahrensdokuAbschnitt {
  return abschnitt("5. Betriebsdokumentation: Zugänge und Rechte", {
    absaetze: [
      "Inhaber haben alle Rechte; nur sie buchen, schreiben Rechnungen fest und ändern Einstellungen. Zugänge für Angebote und Rechnungen schreiben und versenden Angebote und legen Rechnungsentwürfe an. Die Steuerberatung liest Auswertungen, Journal, Konten, Belege, Rechnungen und Exporte, ändern kann sie nichts. Der Server prüft das bei jeder Anfrage; jede Änderung steht mit dem Konto als Akteur im Änderungsprotokoll (GoBD Rz. 100).",
      s.sso
        ? "Die Anmeldung läuft über Single Sign-on (OIDC). Die Rolle ergibt sich aus der Gruppe beim Anbieter, wird bei der Anmeldung bestätigt und gilt nur für eine begrenzte Frist; die Liste nennt die Konten, die sich bisher angemeldet haben."
        : "Weitere Konten, auch für weitere Inhaber, entstehen nur über die Einladung eines Inhabers und lassen sich sperren und entfernen; ein aktiver Inhaber bleibt immer. Wer eingeladen, gesperrt oder entfernt hat, steht im Änderungsprotokoll.",
      s.company?.mcpEnabled
        ? "Programme und KI-Assistenten greifen mit API-Tokens zu, die ein Inhaber anlegt und widerruft; jedes Token hat nur die genannten Rechte und läuft ab. Im Änderungsprotokoll steht das Token als Akteur."
        : "Der Zugang für Programme über API-Tokens (MCP, REST-API) ist ausgeschaltet.",
      ...(s.company?.mcpEnabled && s.tokens.some((t) => t.scopes.includes("haben:entwuerfe"))
        ? [
            "Entwürfe vom KI-Assistenten: Ein Token mit haben:entwuerfe legt Entwürfe für Rechnungen und Angebote an und ändert nur die, die es selbst angelegt hat. Nummer, Buchung und Versand gibt es erst, wenn der Inhaber den Entwurf in Haben festschreibt; der Entwurf nennt den Assistenten.",
          ]
        : []),
      ...(s.company?.mcpEnabled && s.tokens.some((t) => t.scopes.includes("haben:bankabruf"))
        ? [
            "Bankabruf vom KI-Assistenten: Ein Token mit haben:bankabruf startet denselben Abruf wie „Jetzt abrufen“ unter Bank. Selbst ordnet es nichts zu und bucht nichts; sind die automatische Zuordnung von Zahlungseingängen und Rücklastschriften oder das automatische Buchen der PayPal-Gebühren eingeschaltet, laufen sie danach wie nach jedem Abruf. TANs und Zugangsdaten gibt nur der Inhaber in Haben ein. Jeder Abruf steht im Abrufprotokoll und mit dem Token als Akteur im Änderungsprotokoll.",
          ]
        : []),
      ...(s.company?.mcpEnabled && s.tokens.some((t) => t.scopes.includes("rechnungen:festschreiben"))
        ? [
            "Festschreiben über die API: Ein Token mit rechnungen:festschreiben schreibt Entwürfe seiner einen Quelle ohne Klick fest, auf demselben Weg wie von Hand (Nummer, PDF, E-Rechnung, Buchung) und mit denselben Prüfungen; Abschlags- und Schlussrechnung, Storno und Korrektur bleiben in Haben. Unbezahlte Entwürfe nur, wenn ein Inhaber das beim Anlegen des Tokens erlaubt hat. Quelle und Freigabe lassen sich danach nicht ändern; die Freigabe steht mit Konto und Zeitpunkt im Änderungsprotokoll („unbezahlt-freigegeben“), ihr Ende mit dem Widerruf des Tokens.",
          ]
        : []),
      ...(s.company?.mcpEnabled && s.tokens.some((t) => t.scopes.includes("lieferscheine:festschreiben"))
        ? [
            "Lieferscheine über die API festschreiben: Ein Token mit lieferscheine:festschreiben schreibt Lieferschein-Entwürfe seiner einen Quelle, die zu einer nicht stornierten Rechnung gehören, ohne Klick fest, mit Nummer und PDF wie von Hand, und bucht nichts. Storno und Korrektur bleiben in Haben.",
          ]
        : []),
      ...(s.company?.mcpEnabled && s.tokens.some((t) => t.scopes.includes("rechnungen:mahnen"))
        ? [
            "Mahnen über die API: Ein Token mit rechnungen:mahnen mahnt überfällige Rechnungen seiner einen Quelle wie unter Mahnwesen (Stufe, Frist, Gebühr und Texte aus den Einstellungen, PDF, auf Wunsch per E-Mail) und bucht nichts. Liegt im Bankabgleich ein noch nicht zugeordneter Eingang mit der Rechnungsnummer im Verwendungszweck oder genau dem offenen Betrag, mahnt es nicht.",
          ]
        : []),
      ...(s.company?.mcpEnabled && s.tokens.some((t) => t.scopes.includes("belege:buchen"))
        ? [
            "Buchen von Belegen über die API: Ein Token mit belege:buchen bucht Eingangsbelege ohne Klick, auf demselben Weg wie von Hand und mit denselben Prüfungen, nur in der Version, die das Programm gelesen hat; die USt-IdNr. des Lieferanten fragt Haben dabei nicht beim BZSt ab. Das Änderungsprotokoll nennt diese Version und das Token als Akteur; Storno und Neuerfassung bleiben in Haben.",
          ]
        : []),
      "Geheimnisse wie Passwörter, Schlüssel, Zugangsdaten und das ELSTER-Zertifikat speichert Haben verschlüsselt (AES-256-GCM) und lässt sie aus dem Änderungsprotokoll aus; in diesem Dokument stehen sie nicht.",
    ],
    liste: [
      ...s.zugaenge.map((z) =>
        [
          `${z.name} (${z.email}): ${rolle(z.role)}`,
          z.createdAt ? `seit ${tag(z.createdAt)}` : "",
          z.lastLoginAt ? `zuletzt angemeldet ${zeit(z.lastLoginAt)}` : "",
          z.lockedAt ? `gesperrt seit ${tag(z.lockedAt)}` : "",
        ]
          .filter(Boolean)
          .join(", "),
      ),
      ...(s.company?.mcpEnabled ? s.tokens.map((t) => `API-Token „${t.name}“: ${tokenRechte(t)}, gültig bis ${tag(t.expiresAt)}`) : []),
    ],
  });
}

function sicherung(s: InstanzStand): string[] {
  const b = s.backup;
  if (b.state === "keins") return ["Haben kennt keinen Lauf des Backup-Containers; wie gesichert wird, steht in den Angaben oben."];
  return [
    `Der Backup-Container sichert Datenbank und Belege täglich, verschlüsselt mit restic${b.target ? ` nach ${b.target.repository}` : ""}, und spielt regelmäßig die letzte Sicherung probeweise in eine Wegwerf-Datenbank ein; dabei werden Hash-Kette und Siegel geprüft, die Prüfwerte älterer Sicherungen mit der laufenden Datenbank und einige Belege mit ihrer Prüfsumme verglichen. ${b.lastBackup ? `Letzte Sicherung: ${zeit(b.lastBackup.at)}${b.lastBackup.snapshot ? ` (Snapshot ${b.lastBackup.snapshot})` : ""}.` : "Noch keine Sicherung lief erfolgreich."}`,
    b.lastCheck
      ? `Letzter bestandener Test-Restore: ${zeit(b.lastCheck.at)}${b.lastCheck.message ? `, ${b.lastCheck.message}` : ""}.`
      : "Ein Test-Restore ist noch nicht bestanden.",
    ...b.failed.map(
      (f) => `${f.kind === "backup" ? "Die letzte Sicherung" : "Der letzte Test-Restore"} am ${zeit(f.run.at)} schlug fehl: ${f.run.message || "ohne Meldung"}`,
    ),
    b.overdue ? "Seit mehr als zwei Tagen lief keine Sicherung erfolgreich durch." : "",
  ];
}

export function betrieb(s: InstanzStand, angaben: ProcedureDetails): VerfahrensdokuAbschnitt {
  const server = angabenAbsaetze(angaben, ["serverbetrieb"]);
  const daten = angabenAbsaetze(angaben, ["datensicherung"]);
  const schluessel = angabenAbsaetze(angaben, ["schluesselablage"]);
  return abschnitt("6. Betriebsdokumentation: Betrieb und Datensicherung", {
    absaetze: [
      "Haben läuft als Server mit einer PostgreSQL-Datenbank und einem Verzeichnis für die Dateien; ERiC läuft für jeden Aufruf in einem eigenen, kurzlebigen Prozess. Bei jedem Start mit einer neuen Version hält Haben Programm- und Datenbankversion fest (Abschnitt 4).",
      ...server.absaetze,
      ...daten.absaetze,
      ...sicherung(s),
      ...schluessel.absaetze,
    ],
    luecken: [...server.luecken, ...daten.luecken, ...schluessel.luecken],
  });
}

export function ergaenzungen(angaben: ProcedureDetails): VerfahrensdokuAbschnitt | null {
  const { absaetze } = angabenAbsaetze(angaben, ["ergaenzungen"]);
  return absaetze.length ? abschnitt("7. Ergänzungen", { absaetze }) : null;
}
