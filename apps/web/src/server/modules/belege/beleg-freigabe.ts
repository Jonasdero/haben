import { bewirtungsbetraege, formatDecimal, formatEuro, formatTaxRate, restLautBeleg, restNachTrinkgeld, type Cents } from "@haben/core";
import { and, eq, gt, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { bookDocumentIn } from "./beleg-buchen.ts";
import { belegBeruehrtPrivatkonto } from "./beleg-gesellschafter.ts";
import { eingabeAusStand } from "./beleg-stand-eingabe.ts";
import { hospitalityNotice, hospitalityVersions } from "./bewirtung.ts";
import { buchungsvorschau, type Buchungsvorschau } from "./buchungsvorschau.ts";
import { getDocument, type Document } from "./documents.ts";
import { belegeMitGleicherNummer, type GleicheNummer } from "./gleiche-nummer.ts";
import { lautBelegGelesen } from "./laut-beleg.ts";
import { type Belegposition, loadPositionen } from "./positionen.ts";
import { inVorlageLautKi, VORLAGE_BUCHEN_TEXT, vorlagegrundlageInTx } from "./vorlagegrundlage.ts";
import { type FreigabeHinweis, type FreigabeAblehnung, abgelehnt, belegVersion, nurImFormular, versionsProblem, alsAblehnung } from "./beleg-version.ts";

/*
 * Belege ändern und buchen über die REST-API (#439, Stufe 2): dieselben Funktionen wie Speichern und Buchen in der
 * Oberfläche (updateDocumentIn, bookDocumentIn), davor die Prüfung der Version, die das Programm gelesen hat. Die Version
 * ist updated_at; jeder, der den Beleg ändert, setzt es neu. Geprüft wird unter der Zeilensperre in derselben Transaktion
 * wie das Schreiben: Hat sich der Beleg seit dem Lesen geändert, schreibt die API nichts (409). Die Freigabe einer Version
 * steht so im Änderungsprotokoll: Die Zeile, die den Beleg bucht, trägt in old_value die freigegebene Version und als
 * Akteur das Token.
 *
 * Bewusst nicht wie im Buchungsdialog: die Abfrage der USt-IdNr. beim BZSt vor dem Buchen eines § 13b- oder
 * Erwerbsbelegs (ustIdVorBuchen), wie auch rechnungen:festschreiben sie nicht stellt. Den Hinweis „Mögliche Dublette“
 * zeigt die Vorschau, und das Buchen verlangt dann eine ausdrückliche Bestätigung.
 */

/** Jede Position samt ihrem Privatanteil, wie das Formular sie zeigt: Auf der Rechnung steht der ganze Betrag */
const mitPrivatanteil = (positionen: readonly Belegposition[]): Belegposition[] =>
  positionen.map((position, i) => {
    const teile = [position, ...positionen.filter((p) => p.parentId === i + 1)];
    const summe = (betrag: (p: Belegposition) => Cents | null) => teile.reduce((s, p) => s + (betrag(p) ?? 0), 0);
    const originalNet = position.originalNet === null ? null : summe((p) => p.originalNet);
    return { ...position, net: summe((p) => p.net), tax: summe((p) => p.tax), originalNet };
  });

/**
 * Was die Oberfläche vor dem Buchen im Formular prüft, bevor sie den Server fragt (NUR_BEIM_BUCHEN in
 * -beleg-pruefung.ts): Die Positionen ergeben das Gesamt laut Beleg auf den Cent, und kein gelesener Satz laut Beleg ist
 * ohne Position. Alles andere prüft bookDocumentIn selbst.
 */
async function formularPruefung(tx: Db | Tx, doc: Document): Promise<FreigabeHinweis[]> {
  const amounts = await tx.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, doc.id));
  const positionen = await loadPositionen(doc.id, tx);
  const fremd = doc.currency !== "EUR";
  const zeige = (cents: Cents) => (fremd ? `${formatDecimal(cents)} ${doc.currency}` : formatEuro(cents));
  const saetze = amounts.map((a) => (fremd ? { net: a.originalNet ?? 0, tax: a.originalTax ?? 0 } : { net: a.net, tax: a.tax }));
  const { gross, tip } = bewirtungsbetraege(mitPrivatanteil(positionen), { ...doc, amounts });
  const rest = restNachTrinkgeld(restLautBeleg(doc.statedGross, saetze, Boolean(doc.reverseCharge)), tip, gross - tip);
  const hinweise: FreigabeHinweis[] = [];
  if (rest !== null && rest !== 0 && doc.statedGross !== null) {
    const fehlt = doc.statedGross < 0 ? rest < 0 : rest > 0;
    const stand = `die Positionen ergeben ${zeige(doc.statedGross - rest)}, das Gesamt laut Beleg ${zeige(doc.statedGross)}`;
    hinweise.push({
      path: "statedGross",
      message: `${zeige(Math.abs(rest))} ${fehlt ? "sind noch nicht verteilt" : "zu viel verteilt"}: ${stand}. Korrigiere lines oder statedGross.`,
    });
  }
  // Bei § 13b und Erwerb rechnet Haben die Steuer selbst; dann gibt es keine Steuer laut Beleg (gelesenOhnePosition)
  const gelesen = doc.reverseCharge ? null : lautBelegGelesen(doc.extraction);
  for (const satz of Object.keys(gelesen?.steuer ?? {}).map(Number)) {
    if (positionen.some((p) => p.taxRate === satz)) continue;
    hinweise.push({
      path: "verworfeneSaetze",
      message: `${formatTaxRate(satz)} laut Beleg hat keine Position. Leg eine Position mit dem Satz an oder verwirf ihn mit verworfeneSaetze.`,
    });
  }
  return hinweise;
}

/**
 * GbR (#2540): Berührt die Buchung ein Privatkonto, verlangt der Buchungsdialog den Gesellschafter
 * (belegVerlangtGesellschafter); bookDocumentIn buchte sonst „ohne Zuordnung“, wie es der Lauf der Dauerbelege braucht.
 */
async function gesellschafterFehlt(tx: Tx, doc: Document, gewaehlt: number | undefined): Promise<FreigabeAblehnung | null> {
  if (gewaehlt !== undefined) return null;
  const privat = belegBeruehrtPrivatkonto(await loadCompany(tx), doc, await loadPositionen(doc.id, tx));
  const text = "Wähle mit gbrPartnerNumber den Gesellschafter für die Einlage oder Entnahme.";
  return privat ? abgelehnt("unprocessable", text, [{ path: "gbrPartnerNumber", message: text }]) : null;
}

const nochNichtBereit = (hinweise: readonly FreigabeHinweis[]) => `Noch nicht bereit: ${hinweise.map((h) => h.message).join(" ")}`;

export type BuchenErgebnis = { ok: true; gebucht: boolean } | FreigabeAblehnung;
type BuchenOptionen = { gbrPartnerNumber?: number; dubletteBestaetigt?: boolean };

/**
 * Ob der gebuchte oder wartende Stand aus der Freigabe genau dieser Version stammt: Die Zeile im Änderungsprotokoll, die
 * den Beleg bucht oder auf den Kurs warten lässt, trägt sie in old_value (Schreibweise von belegVersion), und seither war
 * der Beleg nie wieder offen. Jede Änderung in Haben und jede Auslesung setzt einen wartenden Beleg auf „neu“ zurück; eine
 * Freigabe davor gilt dann nicht mehr. Nur der Kurs des Monats darf dazwischen kommen: Er bucht den freigegebenen Stand.
 */
async function alsVersionFreigegeben(tx: Tx, id: string, version: string): Promise<boolean> {
  const a = schema.auditLog;
  const danach = alias(a, "danach");
  const wiederOffen = tx
    .select({ id: danach.id })
    .from(danach)
    .where(
      and(
        eq(danach.tableName, "documents"),
        eq(danach.rowId, id),
        eq(danach.action, "UPDATE"),
        gt(danach.id, a.id),
        sql`${danach.newValue}->>'status' not in ('gebucht', 'wartend')`,
      ),
    );
  const [zeile] = await tx
    .select({ id: a.id })
    .from(a)
    .where(
      and(
        eq(a.tableName, "documents"),
        eq(a.rowId, id),
        eq(a.action, "UPDATE"),
        sql`${a.newValue}->>'status' in ('gebucht', 'wartend')`,
        sql`to_char((${a.oldValue}->>'updated_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') = ${version}`,
        notExists(wiederOffen),
      ),
    )
    .limit(1);
  return zeile !== undefined;
}

/**
 * Ein gebuchter oder wartender Beleg: Hat das Programm diesen Stand gelesen oder freigegeben, bucht die API nichts ein
 * zweites Mal (gebucht: false). Ist ein anderer Stand gebucht, etwa nach einer Änderung in Haben, lehnt sie ab; ein
 * wartender Beleg mit anderem Stand geht weiter durch die Versionsprüfung. null: wie jeder offene Beleg weiter.
 */
async function schonGebucht(tx: Tx, doc: Document, version: string): Promise<BuchenErgebnis | null> {
  if (!doc.lockedAt && doc.status !== "wartend") return null;
  if (belegVersion(doc) === version || (await alsVersionFreigegeben(tx, doc.id, version))) return { ok: true, gebucht: false };
  if (!doc.lockedAt) return null;
  const text = "Der Beleg ist schon gebucht, aber nicht mit dem Stand dieser version. Lies ihn neu und prüfe die Buchung in Haben.";
  return abgelehnt("conflict", text, [{ path: "version", message: "Gebucht ist ein anderer Stand" }]);
}

const MOEGLICHE_DUBLETTE =
  "Mögliche Dublette: Vom selben Lieferanten gibt es schon einen Beleg mit dieser Rechnungsnummer. Ist es dieselbe Rechnung, stünde die Ausgabe " +
  "nach dem Buchen doppelt in den Büchern, mit Vorsteuerabzug auch die Vorsteuer. Ist es eine andere, buche mit duplicateConfirmed: true.";

/** Der Hinweis „Mögliche Dublette“ im Buchungsdialog (#1314): Die API bucht dann erst mit ausdrücklicher Bestätigung */
async function dublettenProblem(tx: Tx, doc: Document): Promise<FreigabeAblehnung | null> {
  const gleiche = await belegeMitGleicherNummer(doc, tx);
  if (gleiche.length === 0) return null;
  const beleg = (g: GleicheNummer) =>
    [`Beleg ${g.id}`, g.invoiceNumber, g.supplierName, g.documentDate, g.gebucht ? "gebucht" : "nicht gebucht"].filter(Boolean).join(", ");
  return abgelehnt(
    "conflict",
    MOEGLICHE_DUBLETTE,
    gleiche.map((g) => ({ path: "duplicateConfirmed", message: beleg(g) })),
  );
}

/**
 * Bucht einen geprüften Beleg mit derselben Funktion wie „Buchen“ in Haben. Ist er schon gebucht, bucht die API nichts
 * ein zweites Mal und antwortet mit gebucht: false; zwei gleichzeitige Aufrufe warten aufeinander an der Zeilensperre.
 */
export async function belegMitVersionBuchen(actor: string, id: string, version: string, optionen: BuchenOptionen): Promise<BuchenErgebnis> {
  const { dubletteBestaetigt, ...buchen } = optionen;
  try {
    return await withActor(actor, async (tx): Promise<BuchenErgebnis> => {
      const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, id)).for("update");
      if (!doc) return abgelehnt("not_found", "Beleg nicht gefunden.");
      const erledigt = await schonGebucht(tx, doc, version);
      if (erledigt) return erledigt;
      const problem = versionsProblem(doc, version);
      if (problem) return problem;
      if (doc.abrechnung) return abgelehnt("unprocessable", `${nurImFormular(doc)} Buche den Beleg dort.`);
      // Die Oberfläche bietet „Buchen“ für eine Vorlagegrundlage gar nicht an; vor den Hinweisen zu Beträgen und Sätzen
      if (await vorlagegrundlageInTx(tx, id)) return abgelehnt("unprocessable", VORLAGE_BUCHEN_TEXT);
      const hinweise = await formularPruefung(tx, doc);
      if (hinweise.length > 0) return abgelehnt("unprocessable", nochNichtBereit(hinweise), hinweise);
      const ohneGesellschafter = await gesellschafterFehlt(tx, doc, buchen.gbrPartnerNumber);
      if (ohneGesellschafter) return ohneGesellschafter;
      const dublette = dubletteBestaetigt ? null : await dublettenProblem(tx, doc);
      if (dublette) return dublette;
      await bookDocumentIn(tx, id, buchen);
      return { ok: true, gebucht: true };
    });
  } catch (error) {
    return alsAblehnung(error);
  }
}

/** Worauf sich die Vorschau bezieht, und was der Buchungsdialog in Haben dazu sagt */
interface VorschauStand {
  version: string;
  gleicheNummer: GleicheNummer[];
  /** Was an den Angaben zur Bewirtung fehlt (#4055), ein Hinweis ohne Namen; null, wenn nichts fehlt */
  bewirtung: string | null;
}

/** „So wird gebucht“ zum gespeicherten Stand, mit der Version und möglichen Dubletten, auf die sich die Vorschau bezieht; null ohne Beleg */
export async function belegBuchungsvorschau(id: string): Promise<(VorschauStand & Buchungsvorschau) | null> {
  const geladen = await getDocument(id);
  if (!geladen) return null;
  const { document: doc, amounts, positionen } = geladen;
  const version = belegVersion(doc);
  if (doc.lockedAt) return { version, gleicheNummer: [], bewirtung: null, problem: "Der Beleg ist schon gebucht." };
  const stand: VorschauStand = {
    version,
    gleicheNummer: await belegeMitGleicherNummer(doc),
    bewirtung: hospitalityNotice(await hospitalityVersions(id), positionen, { ...doc, amounts }),
  };
  const grund = nurImFormular(doc);
  if (grund) return { ...stand, problem: `${grund} Die Vorschau steht dort auf der Seite des Belegs.` };
  // Bei einer Vorlagegrundlage nennt buchungsvorschau den Grund, nicht Hinweise zu Beträgen
  const hinweise = doc.abgelegtAm || (await inVorlageLautKi(id)) ? [] : await formularPruefung(db, doc);
  if (hinweise.length > 0) return { ...stand, problem: nochNichtBereit(hinweise) };
  return { ...stand, ...(await buchungsvorschau(id, eingabeAusStand(doc, amounts, positionen), { amounts, positionen })) };
}
