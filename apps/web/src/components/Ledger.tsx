import { formatEuro, kalenderjahr, saldoAnzeige, saldoSeite, type Kontenrahmen } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { formatDate } from "../lib/format.ts";
import { siehtSeite } from "../lib/rollen.ts";
import { monateImJahr } from "../lib/jahre.ts";

/** Auswahl des Zeitraums: Jahr, Quartale, Monate in der Reihenfolge des Wirtschaftsjahres mit Kalenderjahr (#2881) */
export function zeitraeume(jahr: number, beginnMonat: number): { value: string; label: string }[] {
  return [
    { value: "jahr", label: "Ganzes Jahr" },
    ...[1, 2, 3, 4].map((q) => ({ value: `q${q}`, label: `${q}. Quartal` })),
    ...monateImJahr(jahr, beginnMonat).map((m) => ({ value: `m${m.index + 1}`, label: m.name })),
  ];
}

/**
 * Saldo eines Kontos in Alltagssprache: Erlöse und Aufwand als positiver Betrag, Bestandskonten
 * mit „Guthaben“ oder „Schuld“. Die Buchhaltungsseite (S/H) steht klein daneben.
 */
export function SaldoBetrag({ kontenrahmen, account, saldo }: { kontenrahmen: Kontenrahmen; account: string; saldo: number }) {
  const { betrag, hinweis } = saldoAnzeige(kontenrahmen, account, saldo);
  const seite = saldoSeite(saldo);
  return (
    <span title={seite ? `${seite === "S" ? "Soll" : "Haben"}-Saldo` : undefined}>
      {formatEuro(betrag)}
      <span className="saldo-hint">
        {hinweis}
        {seite && <span className="side-mark">{seite}</span>}
      </span>
    </span>
  );
}

/** Herkunft einer Journalbuchung */
export const JOURNAL_SOURCE = {
  // Eigene Buchung neben dem Beleg, wenn dessen Leistung beim Buchen noch nicht ausgeführt war (#693)
  freigabe: "Vorsteuerfreigabe",
  // Zahlung eines bar oder privat bezahlten Belegs, der früher gebucht ist (#2147)
  belegzahlung: "Zahlung zum Beleg",
  invoice: "Rechnung",
  document: "Beleg",
  allocation: "Bank",
  asset: "Anlage",
  fahrzeug: "Fahrzeug",
  pauschale: "Pauschale",
  pauschaleArbeitszimmer: "Arbeitszimmer",
  kasse: "Kasse",
  ausbuchung: "Ausbuchung",
  manuell: "Manuell",
  eroeffnung: "Eröffnung",
  ausschuettung: "Ausschüttung",
  lohn: "Lohn",
  import: "Import",
  verrechnung: "Verrechnung",
} as const;
export type JournalSource = keyof typeof JOURNAL_SOURCE;

/**
 * Detailseite des Vorgangs hinter einer Buchung; bei einer Bankzuordnung ihr Umsatz im Bankabgleich (#1855), bei einer
 * übernommenen Buchung mit Verweis ihr Beleg im Archiv (#2651)
 */
export type Vorgang =
  | { to: "/rechnungen/$id" | "/belege/$id" | "/anlagen/$id" | "/anlagen/fahrzeuge/$id" | "/archiv/beleg/$id"; id: string }
  | { to: "/bank"; umsatz: string };

/** Herkunft einer Pauschale; die Jahrespauschale Arbeitszimmer hat eine eigene (#2391), steht aber auf derselben Seite */
export const istPauschale = (sourceType: string): boolean => sourceType === "pauschale" || sourceType === "pauschaleArbeitszimmer";

/**
 * Vorgang zur Herkunft einer Buchung, wenn er eine eigene Detailseite hat (Journal und Kontenblatt); sonst null, dann
 * führt die Seite auf die Übersicht (Bank, Kasse, Lohn, …) oder zeigt nur die Herkunft.
 */
export function vorgangZurHerkunft(e: {
  sourceType: string;
  sourceId: string;
  invoiceId: string | null;
  documentId: string | null;
  transactionId: string | null;
  voucherId: string | null;
}): Vorgang | null {
  if (e.sourceType === "invoice") return { to: "/rechnungen/$id", id: e.sourceId };
  // Freigabe der Vorsteuer zum Leistungsdatum (#693): Quelle ist der Beleg selbst (vorsteuer-freigabe.ts)
  if (e.sourceType === "document" || e.sourceType === "freigabe" || e.sourceType === "belegzahlung") return { to: "/belege/$id", id: e.sourceId };
  // Verrechnung mit einer Kundenkorrektur (#877) bzw. zweier Belege (#786): auf den Vorgang, nicht auf die Bank
  if (e.sourceType === "verrechnung") return vorgangZumBeleg(e);
  if (e.sourceType === "asset") return { to: "/anlagen/$id", id: e.sourceId };
  if (e.sourceType === "fahrzeug") return { to: "/anlagen/fahrzeuge/$id", id: e.sourceId };
  // Zahlung über die Bank (#1855): Quelle ist die Zuordnung, und die hängt an ihrem Umsatz
  if (e.sourceType === "allocation" && e.transactionId) return { to: "/bank", umsatz: e.transactionId };
  // Übernommene Buchung mit Verweis auf ihren Beleg (#2651): das Original im Archiv
  if (e.sourceType === "import" && e.voucherId) return { to: "/archiv/beleg/$id", id: e.voucherId };
  return null;
}

/**
 * Rechnung oder Beleg, an dem etwas hängt: an einer Verrechnung im Journal und an einer Zuordnung unter „Zugeordnet“ im
 * Bankabgleich (#2187). Die Rechnung geht vor; eine Rücklastschrift ist als Zahlung auf die Rechnung gespeichert.
 */
export function vorgangZumBeleg(e: { invoiceId: string | null; documentId: string | null }): Vorgang | null {
  if (e.invoiceId) return { to: "/rechnungen/$id", id: e.invoiceId };
  if (e.documentId) return { to: "/belege/$id", id: e.documentId };
  return null;
}

/**
 * Link auf den Vorgang. Den Umsatz öffnet die Bank in allen Konten und ohne Filter, damit er sicher in der Liste steht
 * (wie aus der Liquiditätsvorschau). Kann die Rolle die Seite nicht öffnen (die Steuerberatung etwa Bank und Anlagen), steht
 * nur der Text, statt dass der Link sie auf ihre Startseite umleitet.
 */
export function VorgangLink({ vorgang, rolle, className, children }: { vorgang: Vorgang; rolle: string; className?: string; children?: ReactNode }) {
  const pfad = vorgang.to === "/bank" ? "/bank" : vorgang.to.replace("$id", vorgang.id);
  if (!siehtSeite(rolle, pfad)) return <span className={className}>{children}</span>;
  return vorgang.to === "/bank" ? (
    <Link to="/bank" search={{ umsatz: vorgang.umsatz, konto: "alle", filter: "alle" }} className={className}>
      {children}
    </Link>
  ) : (
    <Link to={vorgang.to} params={{ id: vorgang.id }} className={className}>
      {children}
    </Link>
  );
}

/**
 * Rückweg von Rechnung, Beleg und Bankumsatz zur Buchung (#1855): ins Journal des Monats, auf die Zeile der Buchung
 * (`#buchung-<id>`, useZielzeile). Mehrere Buchungen, etwa nach Storno oder Aufhebung, stehen nebeneinander.
 */
export function BuchungLinks({ buchungen }: { buchungen: { id: string; date: string; reversal: boolean }[] }) {
  return buchungen.map((b, i) => (
    <Fragment key={b.id}>
      {i > 0 && ", "}
      <BuchungLink id={b.id} date={b.date}>
        {b.reversal ? "Gegenbuchung" : "Buchung"} vom {formatDate(b.date)}
      </BuchungLink>
    </Fragment>
  ));
}

/** Eine Buchung im Journal ihres Monats, mit Anker auf ihre Zeile; auch der Storno-Hinweis am Beleg nutzt ihn */
export function BuchungLink({ id, date, children }: { id: string; date: string; children?: ReactNode }) {
  return (
    // Das Journal blättert nach Kalendermonaten (jahr und monat wie ein Voranmeldungszeitraum)
    <Link to="/buchungen" search={{ jahr: kalenderjahr(date), monat: Number(date.slice(5, 7)) }} hash={`buchung-${id}`}>
      {children}
    </Link>
  );
}

/**
 * Herkünfte für die Auswahl über dem Journal: nur die, die im Monat vorkommen, in der Reihenfolge von JOURNAL_SOURCE;
 * die gewählte bleibt stehen, auch wenn ein anderer Monat sie nicht hat (DESIGN.md › Filter über Listen)
 */
export function herkunftOptionen(counts: Readonly<Record<string, number>>, gewaehlt: JournalSource | undefined): JournalSource[] {
  return (Object.keys(JOURNAL_SOURCE) as JournalSource[]).filter((s) => (counts[s] ?? 0) > 0 || s === gewaehlt);
}

/** Letzter Tag vor einem ausschließlichen Enddatum (YYYY-MM-DD) */
export function lastDayBefore(iso: string): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** Kurzes Datum ohne Jahr: 30.09. */
export function shortDate(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
}
