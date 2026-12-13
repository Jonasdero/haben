import { dueDate, lastMonthOfPeriod, latestEndedPeriod, parsePeriodKey, periodKey, periodLabel, previousPeriod, type VatPeriod } from "@haben/core";
import { z } from "zod";
import { abgleichIssues, vatAbgleich } from "../auswertungen/index.ts";
import { kleinunternehmerForMonth, loadCompany } from "../stammdaten/index.ts";
import { ausstehendeFreigaben, computeVatFigures, dauerfristFor, loadFrequencies, preflight, returnsForPeriod } from "../umsatzsteuer/index.ts";
import { McpError } from "./tokens.ts";
import { euro, link, type McpTool, tool } from "./werkzeug.ts";

/*
 * Umsatzsteuer-Voranmeldung: welcher Zeitraum gemeint ist (auch für uebersicht und ustva_ausfuellliste) und das Werkzeug
 * umsatzsteuer_voranmeldung.
 */

/**
 * Zeitraum, der als Nächstes abzugeben ist (der Vormonat oder das letzte volle Quartal nach dem eingestellten
 * Voranmeldungszeitraum), nach dem Datum in Deutschland und nicht der Zeitzone des Servers. Befreit: der Vormonat.
 */
export async function filingPeriod(today: string): Promise<VatPeriod> {
  const month = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
  return latestEndedPeriod(await loadFrequencies(), month) ?? previousPeriod(month);
}

export async function periodFrom(key: string | undefined, today: string): Promise<VatPeriod> {
  if (!key) return filingPeriod(today);
  const period = parsePeriodKey(key);
  if (!period) throw new McpError(`Zeitraum „${key}“ ungültig, erwartet JJJJ-MM oder JJJJ-Q1 bis JJJJ-Q4.`);
  return period;
}

/** Kleinunternehmer am Ende des Zeitraums */
export function kleinunternehmerFor(period: VatPeriod): Promise<boolean> {
  const last = lastMonthOfPeriod(period);
  return kleinunternehmerForMonth(last.year, last.month);
}

export const VORANMELDUNG_TOOLS: McpTool[] = [
  tool({
    name: "umsatzsteuer_voranmeldung",
    title: "Umsatzsteuer-Voranmeldung",
    description:
      "Kennzahlen der Umsatzsteuer-Voranmeldung eines Monats oder Quartals aus den Buchungen, gespeicherter Stand (Entwurf oder gesendet), Fälligkeit " +
      "und die Vorprüfung: was im Zeitraum noch offen ist und die Zahlen verfälschen könnte, dazu der Abgleich mit dem Journal. " +
      "Ohne Zeitraum der Monat oder das Quartal, das als Nächstes abzugeben ist. Gesendet wird nur in Haben selbst.",
    scope: "haben:lesen",
    input: {
      zeitraum: z
        .string()
        .regex(/^\d{4}-(\d{2}|Q[1-4])$/)
        .optional()
        .describe("Monat als JJJJ-MM oder Quartal als JJJJ-Q1 bis JJJJ-Q4"),
    },
    run: async ({ zeitraum }, { today }) => {
      const period = await periodFrom(zeitraum, today);
      const [company, returns, figures, abgleich, kleinunternehmer] = await Promise.all([
        loadCompany(),
        returnsForPeriod(period),
        computeVatFigures(period),
        vatAbgleich(period),
        kleinunternehmerFor(period),
      ]);
      const current = returns.find((r) => r.status === "draft") ?? returns[0] ?? null;
      const issues = [...(await ausstehendeFreigaben(today)), ...(await preflight(period, figures)), ...abgleichIssues(abgleich)];
      return {
        zeitraum: periodKey(period),
        bezeichnung: periodLabel(period),
        kleinunternehmer,
        versteuerung: figures.versteuerung,
        faellig: dueDate(period, company.bundesland, await dauerfristFor(period.year)),
        ausDenBuchungen: {
          kz81Bemessungsgrundlage19: euro(figures.kz81),
          steuer19: euro(figures.tax81),
          kz86Bemessungsgrundlage7: euro(figures.kz86),
          steuer7: euro(figures.tax86),
          kz21: euro(figures.kz21),
          kz45: euro(figures.kz45),
          kz60: euro(figures.kz60),
          kz48: euro(figures.kz48),
          kz50MinderungForderungsausfall: euro(figures.kz50),
          kz66Vorsteuer: euro(figures.kz66),
          kz46: euro(figures.kz46),
          kz47: euro(figures.kz47),
          kz84: euro(figures.kz84),
          kz85: euro(figures.kz85),
          kz67: euro(figures.kz67),
          kz41: euro(figures.kz41),
          kz43: euro(figures.kz43),
          kz89: euro(figures.kz89),
          kz93: euro(figures.kz93),
          kz61: euro(figures.kz61),
          kz62: euro(figures.kz62),
        },
        gespeichert: current
          ? {
              status: current.status === "sent" ? "gesendet" : "entwurf",
              berichtigt: current.berichtigt,
              quelle: current.source,
              kz83Zahllast: euro(current.kz83),
            }
          : null,
        vorpruefung: issues.map((i) => ({ hinweis: i.text, art: i.tone, link: link(i.link) })),
        link: link(`/umsatzsteuer/${periodKey(period)}`),
      };
    },
  }),
];
