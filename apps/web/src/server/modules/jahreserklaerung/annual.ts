import { abgabeNichtErsetzt } from "./abgabe-stand.ts";
import { kleinunternehmerAbzuege } from "./euer-ku.ts";
import {
  type Cents,
  type EuerResult,
  type Aufwandskategorie,
  type ExpenseCategory,
  type PauschaleArt,
  isEinzelunternehmen,
  isKapitalgesellschaft,
} from "@haben/core";
import { euerTotals, euerUstUmgliedern, type AveuerAnlage, type ElsterClient, type ElsterResult, type EuerFigureKey, type EuerFigures } from "@haben/elster";
import { and, desc, eq } from "drizzle-orm";
import { iabEuerWerte, jahrespauschaleBetrag, listAssets, tagespauschaleAusschluss } from "../buchhaltung/index.ts";
import { kleinunternehmerForYear, missingAnnualFields, loadCompany, versteuerungForYear, type CompanyField } from "../stammdaten/index.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import {
  euerForYear,
  lohnZahlungenUmJahreswechsel,
  umsatzsteuerVorjahreUmJahreswechsel,
  vorauszahlungVorjahrHinweis,
  zehnTageKennzeichen,
} from "../auswertungen/index.ts";
import { uebermitteln } from "../elster/index.ts";

export { AnnualError } from "./fehler.ts";
import { AnnualError } from "./fehler.ts";
import { erklaerteZeilen } from "./zeilenwerte.ts";
import { gesendeteEuerWerte, iabBerichtigungNoetig, submissions } from "./abgaben.ts";
import { privateMovements } from "./entnahmen-einlagen.ts";
import { abweichungHinweis, companyDataIssues, yearIssues } from "./erklaerung-hinweise.ts";
import { annualXml, type Checked } from "./erklaerung-xml.ts";
import { estGewinnIssues, type EstGewinn } from "./est-gewinn.ts";
import { euerIssues } from "./euer-hinweise.ts";
import type { AnnualForm, AnnualSubmitOptions, EuerYear } from "./typen.ts";
import { ustIssues, ustYear, type UstYear } from "./ust-erklaerung.ts";

// Bleiben aus annual.ts importierbar für index.ts und mein-elster.ts, deren Importzeilen #3000 und #2978 berühren
export { loadAnnualProtocol } from "./abgaben.ts";
export { annualXml } from "./erklaerung-xml.ts";
export { estGewinnIssues } from "./est-gewinn.ts";
export type { AnnualForm } from "./typen.ts";

// ------------------------------------------------------------------ Anlage EÜR

/**
 * Kategorie der Belege → Zeile der Anlage EÜR; Anlagen über die AfA, die Einfuhrumsatzsteuer als gezahlte Vorsteuer. Nicht
 * abziehbare Geschenke kommen nie als Zeile „ausgabe:…“ an: Die EÜR führt sie nur nachrichtlich (Zeile 62, Kz 164, #2474).
 */
const EUER_CATEGORY_FIELDS: Record<Exclude<Aufwandskategorie, "geschenkeNichtAbziehbar">, EuerFigureKey> = {
  software: "edv",
  edv: "edv",
  // Anlage EÜR 2025: Erhaltungsaufwendungen (Zeile 48, Kz 225) und Miete/Pacht für Geschäftsräume (Zeile 39, Kz 150)
  reparatur: "erhaltung",
  miete: "miete",
  // § 4 Abs. 5 Satz 1 Nr. 6b EStG: die Aufwendungen für das häusliche Arbeitszimmer, Zeile 65 der Anlage EÜR 2025 (E6003101)
  arbeitszimmer: "arbeitszimmer",
  // Anlage EÜR 2025, Zeile 47 (Kz 222) „Miete/Leasing für bewegliche Wirtschaftsgüter (ohne Kfz)“ (#2363)
  geraeteMiete: "mieteLeasing",
  geraeteLeasing: "mieteLeasing",
  hardware: "gwg",
  telefon: "telekommunikation",
  internet: "telekommunikation",
  buero: "arbeitsmittel",
  literatur: "arbeitsmittel",
  porto: "arbeitsmittel",
  // Anlage EÜR 2025, Zeile 60 „Übrige unbeschränkt abziehbare Betriebsausgaben“
  betriebsbedarf: "uebrige",
  // Anlage EÜR 2026, Zeile 54 (Kz 227). Porto der Verwaltung bleibt bei den Arbeitsmitteln (Zeile 52).
  verpackung: "verpackungTransport",
  ausgangsfrachten: "verpackungTransport",
  fortbildung: "fortbildung",
  fahrtkosten: "kfzSonstige",
  uebernachtung: "reisekosten",
  werbung: "werbung",
  bewirtung: "bewirtung",
  geschenke: "geschenke",
  beratung: "beratung",
  buchfuehrung: "beratung",
  wareneinkauf: "waren",
  fremdleistung: "fremdleistungen",
  geldverkehr: "uebrige",
  kfzBetrieb: "kfzSonstige",
  kfzVersicherung: "kfzSteuerVersicherung",
  kfzSteuer: "kfzSteuerVersicherung",
  kfzReparatur: "kfzSonstige",
  kfzLeasing: "kfzLeasing",
  // Zeile 70 „Sonstige tatsächliche Fahrtkosten ohne AfA und Zinsen“; eine Zeile „sonstige Kfz-Kosten“ gibt es nicht
  kfzSonstige: "kfzSonstige",
  versicherung: "beitraegeVersicherungen",
  beitraege: "beitraegeVersicherungen",
  // Zeile 30: Gehälter, Löhne und Versicherungsbeiträge für Arbeitnehmer (Anleitung zur Anlage EÜR 2025)
  berufsgenossenschaft: "personal",
  versorgungskassen: "personal",
  sonstiges: "uebrige",
};

/**
 * Pauschalen ohne Beleg: Homeoffice als Tagespauschale, Fahrten als Nutzungseinlage, Verpflegung als beschränkt abziehbar,
 * die Wege zur Betriebsstätte in der eigenen Zeile der Entfernungspauschale (Zeile 73 der Anlage EÜR 2025)
 */
const PAUSCHALE_FIELDS: Record<PauschaleArt, EuerFigureKey> = {
  homeoffice: "tagespauschale",
  fahrt: "fahrtNutzungseinlage",
  verpflegung: "verpflegung",
  entfernung: "entfernungspauschale",
  // § 4 Abs. 5 Satz 1 Nr. 6b EStG: dieselbe Zeile wie der Beleganteil (E6003101), nicht die Tagespauschale
  arbeitszimmer: "arbeitszimmer",
};

/** Verteilt die EÜR von Haben auf die Zeilen der Anlage EÜR. Summen und Gewinn bleiben gleich. */
function euerFigures(euer: EuerResult): EuerFigures {
  const figures: EuerFigures = {};
  const add = (key: EuerFigureKey, cents: Cents) => {
    if (cents !== 0) figures[key] = (figures[key] ?? 0) + cents;
  };
  for (const line of [...euer.einnahmen, ...euer.ausgaben]) {
    if (line.key.startsWith("ausgabe:")) {
      const category = line.key.slice("ausgabe:".length) as ExpenseCategory;
      add(category in EUER_CATEGORY_FIELDS ? EUER_CATEGORY_FIELDS[category as keyof typeof EUER_CATEGORY_FIELDS] : "uebrige", line.amount);
      continue;
    }
    if (line.key.startsWith("pauschale:")) {
      add(PAUSCHALE_FIELDS[line.key.slice("pauschale:".length) as PauschaleArt], line.amount);
      continue;
    }
    const key = (
      {
        einnahmenKleinunternehmer: "kleinunternehmer",
        einnahmenSteuerpflichtig: "steuerpflichtig",
        einnahmenSteuerfrei: "steuerfrei",
        // Zeile 19 „Veräußerung oder Entnahme von Anlagevermögen“ (E6000801), Entnahme einer Anlage (#1970)
        anlagenabgang: "anlagenabgang",
        privateKfz: "privateKfz",
        sachentnahmen: "sachentnahmen",
        vereinnahmteUst: "vereinnahmteUst",
        ustEntnahmen: "vereinnahmteUst",
        erstatteteUst: "erstatteteUst",
        afa: "afaBeweglich",
        sonderAfa: "sonderAfa",
        gwg: "gwg",
        sammelposten: "sammelposten",
        restbuchwert: "restbuchwert",
        personal: "personal",
        // Zinsen und Zuschläge zu betrieblichen Steuern: übrige unbeschränkt abziehbare Betriebsausgaben, nicht die
        // Schuldzinsen der Zeilen 55 und 56 (die rechnen für § 4 Abs. 4a EStG mit Darlehenszinsen)
        steuerNebenleistungen: "uebrige",
        schuldzinsenAnlage: "schuldzinsenAnlage",
        schuldzinsen: "schuldzinsen",
        vorsteuer: "vorsteuer",
        gezahlteUst: "gezahlteUst",
        // Kursgewinne sind nicht steuerbare Einnahmen, Kursverluste übrige Ausgaben
        kursgewinne: "steuerfrei",
        kursverluste: "uebrige",
        // Nur bei GmbH und UG, die keine Anlage EÜR abgeben (#2650); hier nur, damit jede Zeile ein Feld hat
        sonstigeEinnahmen: "steuerfrei",
        sonstigeAusgaben: "uebrige",
      } as const
    )[line.key as Exclude<EuerResult["einnahmen"][number]["key"], `ausgabe:${string}` | `pauschale:${string}`>];
    add(key, line.amount);
  }
  if (euer.bewirtungNichtAbziehbar !== 0) figures.bewirtungNichtAbziehbar = euer.bewirtungNichtAbziehbar;
  if (euer.geschenkeNichtAbziehbar !== 0) figures.geschenkeNichtAbziehbar = euer.geschenkeNichtAbziehbar;
  if (euer.gewerbesteuerNichtAbziehbar !== 0) figures.gewerbesteuerNichtAbziehbar = euer.gewerbesteuerNichtAbziehbar;
  return figures;
}

export async function euerYear(year: number): Promise<EuerYear> {
  const [euer, movements, assets, lohnUmJahreswechsel, ustUmJahreswechsel, vorauszahlungHinweis, zehnTage, iab, ausschluss] = await Promise.all([
    euerForYear(year),
    privateMovements(year),
    listAssets(year),
    lohnZahlungenUmJahreswechsel(year),
    umsatzsteuerVorjahreUmJahreswechsel(year),
    vorauszahlungVorjahrHinweis(year),
    zehnTageKennzeichen(year),
    iabEuerWerte(year),
    tagespauschaleAusschluss(year),
  ]);
  // figures.arbeitszimmer trägt die Belege UND die Pauschale; der Betrag der Pauschale trennt beide für den Hinweis
  const pauschaleArbeitszimmer = await jahrespauschaleBetrag(year);
  // Ein negativer Saldo zwischen Zeile 58 und Zeile 18 wird umgegliedert, damit Anzeige und Übermittlung gleich sind (#933)
  const roheFiguren: EuerFigures = { ...euerFigures(euer), ...movements, ...iab.figures };
  const kuAbzuege = await kleinunternehmerAbzuege(year);
  if (kuAbzuege !== undefined) roheFiguren.kleinunternehmerAbzuege = kuAbzuege;
  const { figures, umgliederungen: ustUmgliederung } = euerUstUmgliedern(roheFiguren, year);
  const anlagen: AveuerAnlage[] = assets
    .filter((a) => a.year && a.method !== "gwg")
    .map((a) => ({
      gruppe: a.method === "sammelposten" ? "sammelposten" : a.kind === "kfz" ? "kfz" : a.kind === "buero" ? "buero" : "andere",
      bezeichnung: a.name,
      anschaffung: a.acquisitionDate,
      // ELSTER-Hilfe zur AVEÜR: Anschaffungskosten und Zugänge nach Herabsetzung gemäß § 7g Abs. 2 EStG.
      anschaffungskosten: a.steuerlicheAnschaffungskosten,
      // Zugänge des Jahres stehen wie bei EasyCash&Tax im Buchwert zu Beginn
      buchwertBeginn: a.year!.opening + a.year!.addition,
      afa: a.year!.depreciation,
      sonderAfa: a.year!.specialDepreciation,
      abgang: a.year!.disposal,
      buchwertEnde: a.year!.closing,
      // Antrieb ist bei erfasster Privatnutzung und bei der AfA nach § 7 Abs. 2a EStG bekannt; sonst gilt das Kfz als Verbrenner
      ...(a.kind === "kfz" ? { elektro: a.method === "elektro" || (a.privateUse ? a.privateUse.drive !== "verbrenner" : false) } : {}),
    }));

  const pendingAssets = assets.filter((a) => a.pending).length;
  return {
    year,
    figures,
    ...euerTotals(figures, ausschluss.betrag),
    tagespauschaleAusschluss: ausschluss,
    jahrespauschale: pauschaleArbeitszimmer,
    anlagen,
    pendingAssets,
    offeneIabPruefungen: iab.offeneIabPruefungen,
    offeneIabReste: iab.offeneIabReste,
    lohnUmJahreswechsel,
    ustUmJahreswechsel,
    vorauszahlungHinweis,
    zehnTage,
    ustUmgliederung,
  };
}

// ------------------------------------------------------------------ Übersicht und Übermittlung

export async function annualOverview(year: number, today: string) {
  const company = await loadCompany();
  const [ust, euer, history] = await Promise.all([ustYear(year), euerYear(year), submissions(year)]);
  // Eine Zeile für alles, was in den Firmendaten fehlt; die Anlage EÜR nennt dazu Einkunftsart und Art des Betriebs
  const base = (weitere: CompanyField[] = []) => [...yearIssues(year, today), ...companyDataIssues(company, weitere)];
  const ersetzt = new Set(history.filter((h) => h.kind === "send" && h.ok).map((h) => h.correctsId));
  const sent = (form: AnnualForm) => history.find((h) => h.form === form && h.kind === "send" && h.ok && !ersetzt.has(h.id)) ?? null;
  // Eine außerhalb von Haben abgegebene Erklärung zählt als erledigt und trägt ihren Betrag (Umsatzsteuer: Abschlusszahlung, EÜR: Gewinn)
  const euerAbgabe = sent("euer");
  const iabBerichtigung = euerAbgabe ? iabBerichtigungNoetig(await gesendeteEuerWerte(euerAbgabe.id), euer.figures) : false;
  const submitted = (form: AnnualForm) => {
    const vermerk = history.find((h) => h.form === form && h.kind === "vermerk" && h.ok);
    if (!vermerk) return null;
    return {
      id: vermerk.id,
      filedOn: vermerk.filedOn,
      transferTicket: vermerk.transferTicket,
      note: vermerk.note,
      amount: vermerk.amount,
      hasPdf: vermerk.hasPdf,
    };
  };
  // Ein Vermerk „außerhalb von Haben abgegeben“ nimmt den Meldungen zu Habens leerem Jahr den Grund (#869)
  const ustVermerk = submitted("ust");
  const euerVermerk = submitted("euer");
  const [ustZeilen, euerZeilen] = await Promise.all([erklaerteZeilen(ustVermerk?.id ?? null), erklaerteZeilen(euerVermerk?.id ?? null)]);
  const kleinunternehmer = await kleinunternehmerForYear(year);
  /*
   * Die Summenzeilen der Seite zeigen nach einem Vermerk die erklärte Zahl (#1076): Habens eigene Rechnung kennt die
   * Veranlagung nicht, und in einem Jahr ohne Buchungen kehrt sie sogar das Vorzeichen um (0,00 - erklärtes Soll).
   * Die gerechneten Werte bleiben daneben stehen, weil vermerkPruefung und der Abweichungshinweis sie brauchen.
   */
  const ustAnzeige = {
    vorauszahlungen: ustZeilen.vorauszahlungen ?? ust.figures.vorauszahlungen,
    abschluss: ustZeilen.abschluss ?? ust.abschluss,
    ausVermerk: { vorauszahlungen: ustZeilen.vorauszahlungen !== undefined, abschluss: ustZeilen.abschluss !== undefined },
  };
  return {
    year,
    ust: {
      ...ust,
      issues: [...base(), ...ustIssues(kleinunternehmer, ust, year, { vermerkt: ustVermerk !== null }), ...abweichungHinweis("ust", ustZeilen, ustVermerk)],
      // Kleinunternehmer geben ab 2024 keine Umsatzsteuererklärung mehr ab (§ 18 Abs. 3 UStG), wie in den Fristen
      geschuldet: !kleinunternehmer || year < 2024,
      sent: sent("ust"),
      submitted: ustVermerk,
      erklaert: ustZeilen,
      anzeige: ustAnzeige,
    },
    euer: {
      ...euer,
      issues: [
        ...base(missingAnnualFields(company)),
        ...euerIssues(euer, { vermerkt: euerVermerk !== null }),
        ...abweichungHinweis("euer", euerZeilen, euerVermerk),
      ],
      sent: euerAbgabe,
      iabBerichtigung,
      submitted: euerVermerk,
      erklaert: euerZeilen,
    },
    // Nur im Einzelunternehmen: Der Gewinn einer GbR steht in der Feststellung, eine GmbH oder UG zahlt keine Einkommensteuer
    est: isEinzelunternehmen(company.rechtsform)
      ? ({
          einkunftsart: company.einkunftsart,
          taetigkeit: company.taetigkeit,
          gewinn: euer.gewinn,
          issues: estGewinnIssues(company, euer, year, today),
        } satisfies EstGewinn)
      : null,
    history,
    versteuerung: await versteuerungForYear(year),
    rechtsform: company.rechtsform,
  };
}

/** Prüft oder übermittelt eine Jahreserklärung über das ELSTER-Gateway; jeder Versuch wird mit XML und Werten gespeichert. */
export function submitAnnual(actor: string, form: AnnualForm, year: number, client: ElsterClient, options: AnnualSubmitOptions): Promise<ElsterResult> {
  return uebermitteln(client, {
    sperre: `haben.jahreserklaerung.${form}.${year}`,
    vorgang: options.kind,
    herstellerId: options.herstellerId,
    pin: options.pin,
    vorbereiten: ({ test, herstellerId }) => prepare(form, year, options, test, herstellerId),
    protokollieren: (result, xml, { figures, correctsId }) =>
      withActor(actor, (tx) =>
        tx.insert(schema.annualSubmissions).values({
          form,
          year,
          kind: options.kind,
          ok: result.ok,
          code: result.code,
          message: result.message,
          transferTicket: result.transferTicket ?? null,
          figures,
          correctsId,
          requestXml: xml,
          responseXml: result.responseXml,
          serverResponseXml: result.serverResponseXml,
          protocolPdf: result.pdf ? Buffer.from(result.pdf) : null,
        }),
      ),
  });
}

/** Unter der Sendesperre: Prüfungen, schon übermittelt?, XML und die gespeicherten Werte */
async function prepare(form: AnnualForm, year: number, options: AnnualSubmitOptions, test: boolean, herstellerId: string) {
  // Eine außerhalb von Haben abgegebene Erklärung ersetzt die Echtübermittlung; beides zugleich wäre eine doppelte Abgabe
  if (options.kind === "send") {
    const [vermerkt] = await db
      .select({ id: schema.annualSubmissions.id })
      .from(schema.annualSubmissions)
      .where(and(eq(schema.annualSubmissions.form, form), eq(schema.annualSubmissions.year, year), eq(schema.annualSubmissions.kind, "vermerk")));
    if (vermerkt) throw new AnnualError("Die Erklärung ist außerhalb von Haben abgegeben; eine Übermittlung aus Haben ist nicht mehr vorgesehen.");
  }
  const checked = await checkAnnual(form, year, options.today);
  const [already] = await db
    .select({ id: schema.annualSubmissions.id })
    .from(schema.annualSubmissions)
    .where(
      and(
        eq(schema.annualSubmissions.form, form),
        eq(schema.annualSubmissions.year, year),
        eq(schema.annualSubmissions.kind, "send"),
        eq(schema.annualSubmissions.ok, true),
        abgabeNichtErsetzt,
      ),
    )
    .orderBy(desc(schema.annualSubmissions.createdAt), desc(schema.annualSubmissions.id))
    .limit(1);
  if (options.berichtigung) {
    if (form !== "euer" || !already) throw new AnnualError("Es gibt keine übermittelte Anlage EÜR für diese Berichtigung.");
    if (!iabBerichtigungNoetig(await gesendeteEuerWerte(already.id), (checked.data as EuerYear).figures)) {
      throw new AnnualError("Seit der letzten Übermittlung haben sich keine IAB-Werte geändert.");
    }
  } else if (already && options.kind === "send") {
    throw new AnnualError("Diese Erklärung ist schon übermittelt. Eine Berichtigung geht über das ELSTER-Portal.");
  }
  const { xml, daten: figures } = await annualXml(form, year, checked, test, herstellerId);
  return { xml, daten: { figures, correctsId: options.berichtigung ? already!.id : null } };
}

/** Firmendaten und Werte des Jahres; Fehler aus den Prüfungen brechen ab */
export async function checkAnnual(form: AnnualForm, year: number, today: string): Promise<Checked> {
  const company = await loadCompany();
  if (form !== "ust" && company.rechtsform === "gbr") {
    throw new AnnualError("Für die GbR stehen die Anlage EÜR und der Gewinn je Gesellschafter unter Feststellung zur Übernahme nach Mein ELSTER bereit.");
  }
  // Eine Kapitalgesellschaft bilanziert und zahlt Körperschaftsteuer: keine Anlage EÜR
  if (form !== "ust" && isKapitalgesellschaft(company.rechtsform)) {
    throw new AnnualError(`${company.rechtsform === "ug" ? "Eine UG" : "Eine GmbH"} gibt keine Anlage EÜR ab.`);
  }
  const data = form === "ust" ? await ustYear(year) : await euerYear(year);
  const formIssues = form === "ust" ? ustIssues(await kleinunternehmerForYear(year), data as UstYear, year) : euerIssues(data as EuerYear);
  const firma = companyDataIssues(company, form === "euer" ? missingAnnualFields(company) : []);
  const issues = [...yearIssues(year, today), ...firma, ...formIssues].filter((i) => i.tone === "fehler");
  if (issues.length > 0) throw new AnnualError(issues.map((i) => i.text).join(" "));
  return { company, data };
}
