import { type HistoryEntry, outcomeError, outcomeStatus } from "../../../components/HistoryList.tsx";
import { ELSTER_KIND_LABEL } from "../../../lib/elster.ts";
import { formatDate } from "../../../lib/format.ts";

export const ART: Record<"neu" | "korrektur" | "storno", string> = { neu: "Bescheinigung", korrektur: "Korrektur", storno: "Stornierung" };

type Versuch = {
  id: string;
  art: keyof typeof ART;
  kind: "validate" | "test" | "send" | "portal";
  ok: boolean;
  code: number;
  message: string;
  datum: string;
  grund: string;
  transferTicket: string | null;
  createdAt: Date | string;
};

/**
 * Der Verlauf einer Bescheinigung für `HistoryList`, der neueste zuerst. Der Server liefert ihn aufsteigend (`stand()` nimmt
 * den letzten); ab 7 Einträgen zeigt die Liste nur die ersten 5, der neueste Versuch läge sonst zugeklappt.
 */
export function lstbHistory(verlauf: readonly Versuch[]): HistoryEntry[] {
  return verlauf.toReversed().map((s) => ({
    id: s.id,
    title: ART[s.art],
    facts: [
      s.kind === "portal" ? "im ELSTER-Portal übermittelt" : ELSTER_KIND_LABEL[s.kind],
      s.transferTicket && `Transferticket ${s.transferTicket}`,
      s.grund && `Grund: ${s.grund}`,
    ],
    error: s.kind === "portal" ? undefined : outcomeError(s),
    // Im Portal übermittelt: vermerkt mit dem Tag laut Protokoll, kein Ergebnis von ERiC
    status: s.kind === "portal" ? { label: "Abgegeben", tone: "ok", detail: formatDate(s.datum) } : outcomeStatus(s.ok, s.createdAt),
  }));
}
