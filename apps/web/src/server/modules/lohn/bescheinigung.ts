import { lstbKmId, toElsterSteuernummer, type LstbWerte, kalenderjahrZeitraum } from "@haben/core";
import { buildLstbAusdruckPdf, companyFilename, namePart } from "@haben/dokumente";
import { buildLStBStornoXml, buildLStBXml, lstbOhneSchnittstelle, type ElsterClient, type ElsterResult, type LStBAnweisung } from "@haben/elster";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import type { LstbAngaben } from "../../db/schema.ts";
import { type Abgabeart, ericKennt, PRODUKT_VERSION, protokollSpalten, SPERRE, uebermitteln, underSendLock, type ElsterVorgang } from "../elster/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { ausdruckQuelle, firmenfehler, type LstbMitarbeiter, lstbMitarbeiter, uebermittelt } from "./bescheinigung-stand.ts";
import { LohnError } from "./employees.ts";

export { type LstbMitarbeiter, type LstbStatus, lstbJahre, lstbMitarbeiter, lstbUebersicht } from "./bescheinigung-stand.ts";

/*
 * Elektronische Lohnsteuerbescheinigung (§ 41b EStG, docs/lohn-plan.md PR 7) je Arbeitnehmer und Jahr aus den
 * festgeschriebenen, nicht stornierten Abrechnungen; gerechnet wird in `lohnsteuerbescheinigung` (@haben/core).
 *
 * Übermitteln: über ERiC nur für Jahre, deren Schnittstelle im ERiC-Paket liegt (bis 2025 ElsterLohn, lstb.ts in
 * @haben/elster). Ab 2026 gilt die Datenart LSTMitteilung (ElsterKMV), deren Schema Haben nicht hat; dann übermittelt der
 * Nutzer im ELSTER-Portal und vermerkt hier Tag und Transferticket. Beides landet in lstb_submissions (nur anhängen).
 * Korrektur und Storno verweisen auf die zuletzt übermittelte Bescheinigung (§ 93c Abs. 3 AO).
 */

const jahr = z.number().int().min(2000).max(2100);

export const lstbSubmitSchema = z.object({ employeeId: z.uuid(), year: jahr, kind: z.enum(["validate", "test", "send"]), pin: z.string().max(64).optional() });
export const lstbStornoSchema = lstbSubmitSchema.extend({ grund: z.string().trim().max(500).default("") });
export const lstbVermerkSchema = z.object({
  employeeId: z.uuid(),
  year: jahr,
  art: z.enum(["neu", "korrektur", "storno"]),
  datum: z.iso.date("Datum im Format JJJJ-MM-TT"),
  transferTicket: z.string().trim().min(1, "Das Transferticket fehlt.").max(100),
  grund: z.string().trim().max(500).default(""),
});

async function angaben(employeeId: string, year: number, q: Db | Tx): Promise<LstbAngaben> {
  const company = await loadCompany(q);
  const fehler = firmenfehler(company);
  if (fehler.length > 0) throw new LohnError(fehler.join(" "));
  // Die Angaben zur Person aus der letzten festgeschriebenen, nicht stornierten Abrechnung des Jahres, wie im Lohnkonto
  const p = schema.payslips;
  const [letzte] = await q
    .select({ mitarbeiter: p.mitarbeiter })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), eq(p.year, year), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(sql`${p.month} desc`, sql`${p.createdAt} desc`)
    .limit(1);
  if (!letzte) throw new LohnError(`Für ${year} ist keine Abrechnung festgeschrieben.`);
  const m = letzte.mitarbeiter;
  return {
    arbeitnehmer: {
      idnr: m.steuerId,
      ordnungsmerkmal: String(m.personalnummer),
      vorname: m.vorname,
      nachname: m.nachname,
      geburtsdatum: m.geburtsdatum,
      strasse: m.strasse,
      plz: m.plz,
      ort: m.ort,
    },
    arbeitgeber: {
      name: company.name,
      steuernummer13: toElsterSteuernummer(company.steuernummer, company.bundesland!),
      finanzamt: company.finanzamt.trim(),
      bundesland: company.bundesland!,
      strasse: company.strasse,
      plz: company.plz,
      ort: company.ort,
    },
  };
}

async function mitarbeiterStand(employeeId: string, year: number, heute: string, q: Db | Tx): Promise<LstbMitarbeiter> {
  const m = (await lstbMitarbeiter(year, heute, q)).find((x) => x.id === employeeId);
  if (!m) throw new LohnError(`Für ${year} gibt es keine Abrechnung dieses Mitarbeiters.`);
  return m;
}

const nummer = (m: LstbMitarbeiter) => m.verlauf.filter(uebermittelt).length + 1;

/** Nach Ablauf der Frist ist bei einer Korrektur der Grund anzugeben (Kommentar im Beispiel ELO_DatenLieferung_LStB_202501_Korrektur.xml) */
const korrekturGrund = (year: number, heute: string) => (heute >= `${year + 1}-03-01` ? ("Einfache Berichtigung" as const) : undefined);

function nichtUeberEric(year: number) {
  const ohne = lstbOhneSchnittstelle(year);
  if (ohne) throw new LohnError(`${ohne} Übermittle sie im ELSTER-Portal und vermerke sie hier.`);
  // Das Plugin checkElsterLohn hat kein Jahr; fehlt es dem geladenen ERiC, gar nicht erst senden
  if (!ericKennt("ElsterLohn"))
    throw new LohnError("Das geladene ERiC kennt das Verfahren ElsterLohn nicht; unter Einstellungen › ELSTER eine andere Version laden.");
}

export interface LstbSubmitOptions {
  kind: ElsterVorgang;
  employeeId: string;
  year: number;
  pin?: string;
  herstellerId?: string;
  heute: string;
}

interface GesendeteBescheinigung {
  employeeId: string;
  year: number;
  art: "neu" | "korrektur" | "storno";
  /** Mit ihr verweisen Korrektur und Storno auf diese Bescheinigung */
  kmId: string;
  refKmId: string | null;
  werte: LstbWerte | null;
  angaben: LstbAngaben;
  /** Tag der Übermittlung */
  datum: string;
  grund: string;
}

export const lstbAbgabe: Abgabeart<GesendeteBescheinigung, "lstb"> = {
  art: "lstb",
  titel: ({ art, year, angaben: { arbeitnehmer } }) =>
    `${{ neu: "", korrektur: "Korrektur der ", storno: "Storno der " }[art]}Lohnsteuerbescheinigung ${year} für ${arbeitnehmer.vorname} ${arbeitnehmer.nachname}`,
  protokollieren: async (tx, versuch) => {
    await tx.insert(schema.lstbSubmissions).values({ ...versuch.daten, ...protokollSpalten(versuch) });
  },
};

/**
 * Prüft oder übermittelt die Bescheinigung eines Mitarbeiters über ERiC: neu, oder als Korrektur der zuletzt übermittelten,
 * wenn die Abrechnungen inzwischen andere Werte ergeben. Stimmen sie überein, gibt es nichts zu senden.
 */
export function submitLstb(actor: string, client: ElsterClient, options: LstbSubmitOptions): Promise<ElsterResult> {
  const { employeeId, year, heute } = options;
  return uebermitteln(client, {
    actor,
    sperre: SPERRE.lstb(employeeId, year),
    vorgang: options.kind,
    herstellerId: options.herstellerId,
    pin: options.pin,
    // ElsterLohn kennt keinen PDF-Druck (ERiC-Entwicklerhandbuch, Tabelle 9-15)
    print: false,
    vorbereiten: async ({ test, herstellerId }) => {
      nichtUeberEric(year);
      const m = await mitarbeiterStand(employeeId, year, heute, db);
      if (m.ergebnis.status !== "bereit") throw new LohnError(m.ergebnis.meldung);
      if (!m.naechste) throw new LohnError("Die Bescheinigung ist übermittelt und stimmt mit den Abrechnungen überein; es gibt nichts zu korrigieren.");
      const a = await angaben(employeeId, year, db);
      const werte = m.ergebnis.werte;
      const km = {
        jahr: year,
        idnr: a.arbeitnehmer.idnr,
        von: werte.von,
        bis: werte.bis,
        steuernummer13: a.arbeitgeber.steuernummer13,
        ordnungsmerkmal: a.arbeitnehmer.ordnungsmerkmal,
      };
      let anweisung: LStBAnweisung;
      if (m.naechste === "neu") {
        anweisung = { art: "Neu", kmId: lstbKmId({ ...km, art: "Neu", nummer: nummer(m) }) };
      } else {
        const ref = m.aktuell?.kmId;
        if (!ref) throw new LohnError("Die Bescheinigung wurde im ELSTER-Portal übermittelt; korrigiere sie dort und vermerke die Korrektur hier.");
        anweisung = {
          art: "Korrektur",
          kmId: lstbKmId({ ...km, art: "Korrektur", nummer: nummer(m) }),
          refKmId: ref,
          korrekturGrund: korrekturGrund(year, heute),
        };
      }
      const xml = buildLStBXml({ anweisung, werte, ...a, herstellerId, produktVersion: PRODUKT_VERSION, test });
      return {
        xml,
        daten: {
          employeeId,
          year,
          art: m.naechste,
          kmId: anweisung.kmId,
          refKmId: anweisung.art === "Korrektur" ? anweisung.refKmId : null,
          werte,
          angaben: a,
          datum: heute,
          grund: "",
        },
      };
    },
    abgabe: lstbAbgabe,
  });
}

/** Storniert die zuletzt über ERiC übermittelte Bescheinigung (LStBStorno) */
export function stornoLstb(actor: string, client: ElsterClient, options: LstbSubmitOptions & { grund: string }): Promise<ElsterResult> {
  const { employeeId, year, heute } = options;
  return uebermitteln(client, {
    actor,
    sperre: SPERRE.lstb(employeeId, year),
    vorgang: options.kind,
    herstellerId: options.herstellerId,
    pin: options.pin,
    print: false,
    vorbereiten: async ({ test, herstellerId }) => {
      nichtUeberEric(year);
      const m = await mitarbeiterStand(employeeId, year, heute, db);
      const aktuell = m.aktuell;
      if (!aktuell || aktuell.art === "storno") throw new LohnError("Es gibt keine übermittelte Bescheinigung, die sich stornieren ließe.");
      if (!aktuell.kmId) throw new LohnError("Die Bescheinigung wurde im ELSTER-Portal übermittelt; storniere sie dort und vermerke das Storno hier.");
      const a = aktuell.angaben;
      const kmId = lstbKmId({
        jahr: year,
        idnr: a.arbeitnehmer.idnr,
        von: aktuell.werte?.von ?? kalenderjahrZeitraum(year).von,
        bis: aktuell.werte?.bis ?? kalenderjahrZeitraum(year).bis,
        steuernummer13: a.arbeitgeber.steuernummer13,
        ordnungsmerkmal: a.arbeitnehmer.ordnungsmerkmal,
        art: "Storno",
        nummer: nummer(m),
      });
      const xml = buildLStBStornoXml({
        kmId,
        refKmId: aktuell.kmId,
        jahr: year,
        idnr: a.arbeitnehmer.idnr,
        ordnungsmerkmal: a.arbeitnehmer.ordnungsmerkmal,
        arbeitgeber: a.arbeitgeber,
        herstellerId,
        produktVersion: PRODUKT_VERSION,
        test,
      });
      const daten = { employeeId, year, art: "storno" as const, kmId, refKmId: aktuell.kmId, werte: null, angaben: a, datum: heute, grund: options.grund };
      return { xml, daten };
    },
    abgabe: lstbAbgabe,
  });
}

/** Werte, die ein Vermerk festhält; keine beim Storno und dort, wo Haben nicht bescheinigen kann („nicht unterstützt“) */
function vermerkWerte(art: z.infer<typeof lstbVermerkSchema>["art"], ergebnis: LstbMitarbeiter["ergebnis"]): LstbWerte | null {
  if (art === "storno") return null;
  if (ergebnis.status === "bereit") return ergebnis.werte;
  if (ergebnis.status !== "nicht-unterstuetzt") throw new LohnError(ergebnis.meldung);
  return null;
}

/**
 * Vermerkt eine im ELSTER-Portal übermittelte Bescheinigung, Korrektur oder Stornierung mit Tag und Transferticket. Neu und
 * Korrektur halten die Werte und die Angaben zu Firma und Person fest, wie Haben sie beim Vermerk hat, wie beim Senden über
 * ERiC: Eine Korrektur trägt eigene Angaben zu beiden (§ 93c Abs. 3 Satz 2 mit Abs. 1 Nr. 2 AO). Das Storno behält die der
 * Bescheinigung, die es aufhebt. Kann Haben für den Mitarbeiter nicht bescheinigen, steht sie ohne Werte im Verlauf.
 */
export async function vermerkeLstb(actor: string, input: z.input<typeof lstbVermerkSchema>, heute: string): Promise<void> {
  const v = lstbVermerkSchema.parse(input);
  if (v.datum > heute) throw new LohnError("Der Tag der Übermittlung liegt in der Zukunft.");
  const vermerken = async (tx: Tx) => {
    const m = await mitarbeiterStand(v.employeeId, v.year, heute, tx);
    const offen = !m.aktuell || m.aktuell.art === "storno";
    if (v.art === "neu" && !offen) throw new LohnError("Für das Jahr ist schon eine Bescheinigung übermittelt; vermerke eine Korrektur oder ein Storno.");
    if (v.art !== "neu" && offen) throw new LohnError("Es gibt keine übermittelte Bescheinigung, die sich korrigieren oder stornieren ließe.");
    const werte = vermerkWerte(v.art, m.ergebnis);
    await tx.insert(schema.lstbSubmissions).values({
      employeeId: v.employeeId,
      year: v.year,
      art: v.art,
      kind: "portal",
      kmId: null,
      refKmId: v.art === "neu" ? null : (m.aktuell?.kmId ?? null),
      werte,
      angaben: v.art === "storno" && m.aktuell ? m.aktuell.angaben : await angaben(v.employeeId, v.year, tx),
      datum: v.datum,
      grund: v.grund,
      ok: true,
      code: 0,
      message: "Im ELSTER-Portal übermittelt",
      transferTicket: v.transferTicket,
      requestXml: "",
      responseXml: "",
      serverResponseXml: "",
    });
  };
  await underSendLock(SPERRE.lstb(v.employeeId, v.year), "send", () => withActor(actor, vermerken));
}

const uebermitteltePerson = ({ vorname, nachname }: LstbAngaben["arbeitnehmer"]) => namePart([vorname, nachname].filter(Boolean).join(" "));

/**
 * Ausdruck für den Arbeitnehmer nach amtlichem Muster (§ 41b Abs. 1 Satz 3 EStG) als PDF, oder sein Entwurf. Der Dateiname
 * der übermittelten Bescheinigung nennt Person und Betrieb, wie sie bei ihr gespeichert sind und im Ausdruck stehen
 * (#2535); der Entwurf nennt nur die Person, mit dem heutigen Namen.
 */
export async function lstbAusdruck(employeeId: string, year: number, heute: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const m = (await lstbMitarbeiter(year, heute)).find((x) => x.id === employeeId);
  const quelle = m && ausdruckQuelle(m);
  if (!m || !quelle) return null;
  const doc = { ...quelle, angaben: quelle.angaben ?? (await angaben(employeeId, year, db)), heute };
  const person = (doc.uebermittlung && uebermitteltePerson(doc.angaben.arbeitnehmer)) || namePart(m.name);
  const stem = `Lohnsteuerbescheinigung-${year}-${person}`;
  const filename = doc.uebermittlung ? companyFilename(stem, doc.angaben.arbeitgeber.name, "pdf") : `${stem}-Entwurf.pdf`;
  return { pdf: buildLstbAusdruckPdf(doc), filename };
}
