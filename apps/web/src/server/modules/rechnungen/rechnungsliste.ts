import { freigabeWeg } from "../../../lib/freigabe.ts";
import { filterRechnungen, type RechnungenAuswahl } from "../../../lib/rechnungsliste.ts";
import { sucheRechnungen } from "../../../lib/rechnungssuche.ts";
import { siehtRechnung } from "../../../lib/rollen.ts";
import { listMarkenprofile } from "../stammdaten/index.ts";
import { invoicesSentByMail } from "./invoice-mail.ts";
import { listInvoices } from "./invoices.ts";
import { invoiceIdsByText } from "./search-volltext.ts";

/** Höchstens so viele Zeilen schickt die Rechnungsliste an den Browser, wie die Listen der Belege und der Bank (#4128) */
export const RECHNUNGSLISTE_GRENZE = 500;

type Rechnung = Awaited<ReturnType<typeof listInvoices>>[number];

/** Suche und Filter der Adresse über alle Rechnungen, die eine Rolle sieht; dieselben Funktionen nimmt die Seite im Browser */
async function auswaehlen(sichtbar: Rechnung[], { suche = "", marke, status, von, bis }: RechnungenAuswahl, rolle: string) {
  const [nachText, profile] = await Promise.all([
    invoiceIdsByText(suche, { includeDrafts: rolle !== "steuerberatung", onlyDrafts: rolle === "vertrieb" }),
    marke ? listMarkenprofile() : [],
  ]);
  return filterRechnungen(sucheRechnungen(sichtbar, suche, new Set(nachText)), { status, von, bis, profil: profile.find((p) => p.id === marke) });
}

const sichtbareRechnungen = async (rolle: string, heute: string) => (await listInvoices(heute)).filter((r) => siehtRechnung(rolle, r.status));

/** Alle festgeschriebenen Rechnungen, die zur Auswahl der Liste passen, auch jenseits ihrer Grenze, für die ZIP (#4059) */
export async function rechnungstreffer(auswahl: RechnungenAuswahl, heute: string): Promise<Rechnung[]> {
  // Die Steuerberatung sieht genau das Festgeschriebene
  const rolle = "steuerberatung";
  return (await auswaehlen(await sichtbareRechnungen(rolle, heute), auswahl, rolle)).treffer;
}

/** Nur was die Liste zeigt und worin der Browser sucht: Bei 500 Zeilen macht jede weitere Angabe die Antwort um gut 10 KB größer */
const zeile = (r: Rechnung, mailed: boolean) => ({
  id: r.id,
  number: r.number,
  kind: r.kind,
  variant: r.variant,
  documentType: r.documentType,
  status: r.status,
  customer: r.customer,
  contactName: r.contactName,
  issueDate: r.issueDate,
  dueDate: r.dueDate,
  gross: r.gross,
  suchBruttoEuro: r.suchBruttoEuro,
  suchBruttoFremd: r.suchBruttoFremd,
  buyerOrderReference: r.buyerOrderReference,
  sellerOrderReference: r.sellerOrderReference,
  markenprofil: r.markenprofil,
  listStatus: r.listStatus,
  paid: r.paid,
  open: r.open,
  settledOn: r.settledOn,
  cancelledBy: r.cancelledBy,
  correctsNumber: r.correctsNumber,
  mailed,
  format: r.format,
});

/**
 * Die Liste unter Rechnungen. Passen alle Rechnungen, die die Rolle sieht, unter die Grenze, schickt der Server sie ohne
 * Filter und Suche (`auswahl` ist null), und der Browser filtert, sucht und zählt darin, ohne sie neu zu laden. Sonst wendet der Server
 * die Auswahl über alle an, schickt höchstens die Grenze und nennt die Zahlen dazu (#4128).
 *
 * Gelesen werden immer alle: Suche und Filter nehmen Kunde und Status, wie `listInvoices` sie ableitet. Teuer war, alle an
 * den Browser zu schicken und dort zu zeichnen.
 */
export async function rechnungsliste(auswahl: RechnungenAuswahl, rolle: string, heute: string) {
  const [sichtbar, mailed] = await Promise.all([sichtbareRechnungen(rolle, heute), invoicesSentByMail()]);
  const vollstaendig = sichtbar.length <= RECHNUNGSLISTE_GRENZE;
  const { treffer, ueberfaellig } = await auswaehlen(sichtbar, vollstaendig ? {} : auswahl, rolle);
  return {
    invoices: treffer.slice(0, RECHNUNGSLISTE_GRENZE).map((r) => zeile(r, mailed.has(r.id))),
    /** Wonach der Server ausgewählt hat; null, wenn er alle Rechnungen schickt */
    auswahl: vollstaendig ? null : auswahl,
    /** Markenprofile, die an den Rechnungen vorkommen, für den Filter; null steht für Rechnungen ohne Profil */
    marken: [...new Set(sichtbar.map((r) => r.markenprofil))],
    freigabe: freigabeWeg(sichtbar),
    anzahl: {
      alle: sichtbar.length,
      treffer: treffer.length,
      /** Für den Chip, im Zeitraum, in der Suche und im Markenprofil, unabhängig vom gewählten Stand */
      ueberfaellig,
      /** Treffer ohne Entwürfe: So viele packt die ZIP */
      festgeschrieben: treffer.filter((r) => r.status === "final").length,
    },
  };
}
