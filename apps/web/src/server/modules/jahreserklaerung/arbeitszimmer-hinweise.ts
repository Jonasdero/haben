import { formatEuro, MONTHS } from "@haben/core";
import type { EuerYear, Issue } from "./typen.ts";

const monatsName = (monat: number): string => MONTHS[monat - 1] ?? String(monat);

/**
 * Hinweise und Sperre zum häuslichen Arbeitszimmer in der Anlage EÜR (#2391): Tagespauschale neben dem Arbeitszimmer
 * (§ 4 Abs. 5 Satz 1 Nr. 6c Satz 3 EStG) und Belege neben der Jahrespauschale (Nr. 6b Satz 3).
 */
export function arbeitszimmerIssues(data: EuerYear): Issue[] {
  const issues: Issue[] = [];
  // Beide Beträge dürfen gebucht sein; in die Erklärung geht nur einer (§ 4 Abs. 5 Satz 1 Nr. 6c Satz 3 EStG).
  // Ohne diesen Satz wundert man sich über die Differenz zur gebuchten Tagespauschale.
  const tagespauschale = data.figures.tagespauschale ?? 0;
  const arbeitszimmer = data.figures.arbeitszimmer ?? 0;
  if (tagespauschale > 0 && arbeitszimmer > 0) {
    // Nr. 6c Satz 3 sagt „soweit“: Der Ausschluss trifft nur die Monate mit Mittelpunkt. Der Betrag kommt aus den
    // gebuchten Pauschalen, nicht aus dem Verhältnis von Monaten zu zwölft, damit die Zahl zum Beleg passt.
    const { betrag: ausschluss, monate } = data.tagespauschaleAusschluss;
    const bleibt = tagespauschale - ausschluss;
    if (ausschluss === 0 && data.jahrespauschale > 0) {
      // Beide Pauschalen liegen im Jahr, aber in verschiedenen Monaten: Dann bleibt jede voll stehen, und der
      // Satz „soweit“ greift nicht. Ein „0,00 Euro gehen nicht ein“ wäre hier irreführend.
      issues.push({
        tone: "hinweis",
        text: `Für das Arbeitszimmer sind ${formatEuro(arbeitszimmer)} und für die Tagespauschale ${formatEuro(tagespauschale)} gebucht, aber in verschiedenen Monaten. Der Abzug der Tagespauschale ist nur unzulässig, soweit sich die Zeiträume decken (§ 4 Abs. 5 Satz 1 Nr. 6c Satz 3 EStG); hier bleibt deshalb jede der beiden Pauschalen in der Summe stehen.`,
        link: "/pauschalen",
      });
    } else if (ausschluss === 0) {
      // Der Betrag auf dem Arbeitszimmer kommt aus Belegen, nicht aus der Pauschale. Nr. 6b greift trotzdem, aber
      // ein Beleg trägt keinen Zeitraum: Welche Monate sich decken, weiß Haben hier nicht, und es verspricht
      // deshalb nichts, was es nicht rechnen kann.
      issues.push({
        tone: "hinweis",
        text: `Auf dem Arbeitszimmer liegen ${formatEuro(arbeitszimmer)} aus Belegen, dazu ${formatEuro(tagespauschale)} Tagespauschale; eine Jahrespauschale ist nicht gebucht. Der Abzug der Tagespauschale ist nicht zulässig, soweit ein Abzug nach Nr. 6b vorgenommen wird (§ 4 Abs. 5 Satz 1 Nr. 6c Satz 3 EStG). Welchen Zeitraum die Belege betreffen, lässt sich aus ihnen nicht ablesen; Haben nimmt deshalb nichts aus der Summe und lässt beides stehen. Prüfe, ob sich die Zeiträume decken.`,
        link: "/pauschalen",
      });
    } else {
      issues.push({
        tone: "hinweis",
        text: `Für das Arbeitszimmer sind ${formatEuro(arbeitszimmer)} und für die Tagespauschale ${formatEuro(tagespauschale)} gebucht. Beides zusammen geht nicht: Der Abzug der Tagespauschale ist nicht zulässig, soweit ein Abzug für das Arbeitszimmer vorgenommen wird (§ 4 Abs. 5 Satz 1 Nr. 6c Satz 3 EStG). Betroffen sind ${monate.map(monatsName).join(", ")}. In die Anlage EÜR gehen deshalb ${formatEuro(ausschluss)} der Tagespauschale nicht ein${bleibt > 0 ? `, ${formatEuro(bleibt)} bleiben` : ", die Tagespauschale fällt ganz aus der Summe"}.`,
        link: "/pauschalen",
      });
    }
  }
  // Nr. 6b Satz 3 stellt die Pauschale „anstelle der Aufwendungen“: Wer seinen Kostenanteil auf der Kategorie bucht
  // UND die Pauschale, zählt beides als Betriebsausgabe. Die Anleitung zur Anlage EÜR will die tatsächlichen
  // Aufwendungen dann als nicht abziehbar; diesen Ausweis führt Haben für das Arbeitszimmer nicht, deshalb sperrt es
  // die Übermittlung, bis eine der beiden Buchungen aufgehoben ist. Die Zeilennummer hängt am Jahr: Der Vordruck 2023
  // führt E6003101 unter Zeile 63 (Zeile 65 war dort der Leasing-Anteil), die Anleitung 2025 unter Zeile 65.
  // Auch eine Erstattung (negativer Beleganteil) sperrt: Sie minderte sonst still die Pauschale in E6003101.
  const beleganteil = arbeitszimmer - data.jahrespauschale;
  if (data.jahrespauschale > 0 && beleganteil !== 0) {
    issues.push({
      tone: "fehler",
      text: `Auf dem Arbeitszimmer ${beleganteil > 0 ? `liegen ${formatEuro(beleganteil)}` : `liegt eine Erstattung von ${formatEuro(-beleganteil)}`} aus Belegen und zusätzlich die Jahrespauschale von ${formatEuro(data.jahrespauschale)}. Die Pauschale gibt es nur anstelle der tatsächlichen Aufwendungen (§ 4 Abs. 5 Satz 1 Nr. 6b Satz 3 EStG); die Anleitung zur Anlage EÜR ${data.year} (Zeile ${data.year <= 2023 ? 63 : 65}) führt die Aufwendungen dann als nicht abziehbar, das kann Haben für das Arbeitszimmer noch nicht. Hebe eine der beiden Buchungen auf: die Jahrespauschale unter Pauschalen oder die Belege mit der Kategorie Arbeitszimmer.`,
      link: "/pauschalen",
    });
  }
  return issues;
}
