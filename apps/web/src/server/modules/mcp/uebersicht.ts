import { dueDate, periodKey, periodLabel, previousMonthKey } from "@haben/core";
import { z } from "zod";
import { openPositions, umsatzImMonat } from "../auswertungen/index.ts";
import { listAccounts } from "../bank/index.ts";
import { countDocuments } from "../belege/index.ts";
import { pendingDepreciation } from "../buchhaltung/index.ts";
import { loadActiveCertificate } from "../elster/index.ts";
import { listFristen, openAppealDeadlines } from "../finanzamt/index.ts";
import { invoiceSummary } from "../rechnungen/index.ts";
import { companyIssueSentences, loadCompany } from "../stammdaten/index.ts";
import { computedValues, dauerfristFor, returnsForPeriod } from "../umsatzsteuer/index.ts";
import { limitSchema, offsetSchema, seite } from "./seite.ts";
import { filingPeriod, kleinunternehmerFor } from "./voranmeldung.ts";
import { euro, link, type McpTool, tool } from "./werkzeug.ts";

/*
 * Werkzeuge für den Stand auf einen Blick: uebersicht, fristen und offene_posten.
 */

export const UEBERSICHT_TOOLS: McpTool[] = [
  tool({
    name: "uebersicht",
    title: "Übersicht",
    description:
      "Stand auf einen Blick: aktuelle Umsatzsteuer-Voranmeldung mit Zahllast und Fälligkeit, offene und überfällige Rechnungen, " +
      "Umsatz netto im Monat und im Vormonat (Erlöskonten nach Buchungsdatum), Belege zu prüfen, Bankumsätze ohne Zuordnung, ausstehende AfA, Einspruchsfristen, ELSTER-Zertifikat und die " +
      "nächsten offenen Fristen. Guter Einstieg vor jeder anderen Frage.",
    scope: "haben:lesen",
    input: {},
    run: async (_args, { today }) => {
      const period = await filingPeriod(today);
      const monat = today.slice(0, 7);
      const vormonat = previousMonthKey(today);
      const [company, returns, computed, invoices, accounts, belegeZuPruefen, afa, appeals, certificate, fristen, kleinunternehmer, umsatz, umsatzVormonat] =
        await Promise.all([
          loadCompany(),
          returnsForPeriod(period),
          computedValues(period),
          invoiceSummary(today),
          listAccounts(),
          countDocuments({ status: "neu" }),
          pendingDepreciation(today),
          openAppealDeadlines(today),
          loadActiveCertificate(),
          listFristen(today),
          kleinunternehmerFor(period),
          // Wie die Kachel der Übersicht: Erlöskonten nach Buchungsdatum, auch Buchungen ohne Rechnung in Haben
          umsatzImMonat(monat),
          umsatzImMonat(vormonat),
        ]);
      const current = returns.find((r) => r.status === "draft") ?? returns[0] ?? null;
      return {
        heute: today,
        firma: company.name,
        firmendatenUnvollstaendig: companyIssueSentences(company),
        voranmeldung: kleinunternehmer
          ? { zeitraum: periodKey(period), hinweis: "Kleinunternehmer: keine Voranmeldung" }
          : {
              zeitraum: periodKey(period),
              bezeichnung: periodLabel(period),
              faellig: dueDate(period, company.bundesland, await dauerfristFor(period.year)),
              status: current?.status === "sent" ? "gesendet" : current ? "entwurf" : "nicht angelegt",
              zahllast: euro(current?.kz83 ?? computed.kz83),
              link: link(`/umsatzsteuer/${periodKey(period)}`),
            },
        rechnungen: {
          offenSumme: euro(invoices.openTotal),
          offenAnzahl: invoices.openCount,
          ueberfaelligAnzahl: invoices.overdueCount,
          entwuerfe: invoices.drafts,
          umsatzNettoMonat: { monat, betrag: euro(umsatz) },
          umsatzNettoVormonat: { monat: vormonat, betrag: euro(umsatzVormonat) },
        },
        belegeZuPruefen,
        bankumsaetzeOhneZuordnung: accounts.map((a) => ({ konto: a.name, anzahl: a.openCount })),
        afaNochNichtGebucht: afa.map((a) => ({ jahr: a.year, anlagen: a.count })),
        einspruchsfristen: appeals.map((a) => ({
          bescheid: a.dateibezeichnung || a.datenart,
          zeitraum: a.veranlagungszeitraum,
          fristende: a.frist!.fristende,
        })),
        elsterZertifikatGueltigBis: certificate?.validUntil ?? null,
        naechsteFristen: fristen
          .filter((f) => f.status === "offen")
          .slice(0, 5)
          .map((f) => ({ datum: f.datum, titel: f.titel, link: link(f.link) })),
      };
    },
  }),

  tool({
    name: "fristen",
    title: "Steuerfristen",
    description:
      "Fristen beim Finanzamt: Voranmeldungen, Jahreserklärungen, Vorauszahlungen, Einspruchsfristen aus Bescheiden und Ablauf des " +
      "ELSTER-Zertifikats. Standard: nur offene Fristen; mit alle=true auch Erledigtes der letzten 60 Tage.",
    scope: "haben:lesen",
    input: { alle: z.boolean().default(false).describe("Auch erledigte Fristen zeigen") },
    run: async ({ alle }, { today }) =>
      (await listFristen(today))
        .filter((f) => alle || f.status !== "erledigt")
        .map((f) => ({
          datum: f.datum,
          art: f.art,
          titel: f.titel,
          detail: f.detail,
          status: f.status,
          ueberfaellig: f.status === "offen" && f.datum < today,
          link: link(f.link),
        })),
  }),

  tool({
    name: "offene_posten",
    title: "Offene Posten",
    description:
      "Offene Forderungen (festgeschriebene Rechnungen, die noch nicht bezahlt sind) und offene Verbindlichkeiten (gebuchte Belege, " +
      "die per Bank zu zahlen sind), nach Fälligkeit, mit Summen und Tagen über Fälligkeit.",
    scope: "haben:lesen",
    input: { limit: limitSchema, offset: offsetSchema },
    run: async ({ limit, offset }, { today }) => {
      const open = await openPositions(today);
      const map = (items: typeof open.receivables) =>
        seite(items, limit, offset).eintraege.map((i) => ({
          nummer: i.number,
          partner: i.party,
          datum: i.date,
          faellig: i.dueDate,
          brutto: euro(i.gross),
          offen: euro(i.open),
          tageUeberfaellig: Math.max(0, i.daysOverdue),
        }));
      return {
        limit,
        offset,
        forderungen: {
          summe: euro(open.receivablesTotal),
          davonUeberfaellig: euro(open.receivablesOverdue),
          anzahl: open.receivables.length,
          total: open.receivables.length,
          posten: map(open.receivables),
        },
        verbindlichkeiten: {
          summe: euro(open.payablesTotal),
          davonUeberfaellig: euro(open.payablesOverdue),
          anzahl: open.payables.length,
          total: open.payables.length,
          posten: map(open.payables),
        },
        link: link("/auswertungen"),
      };
    },
  }),
];
