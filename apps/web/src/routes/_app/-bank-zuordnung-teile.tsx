import { formatEuro } from "@haben/core";
import { getRouteApi } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { vorschlagTitel } from "../../components/DirektVorschlag.ts";
import { useGbrPartnerFeld } from "../../components/GbrPartnerSelect.tsx";
import { Field } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { BuchungLinks, VorgangLink, vorgangZumBeleg } from "../../components/Ledger.tsx";
import { formatDate } from "../../lib/format.ts";
import { type Allocation, type Data, type Detail, itemLabel, zuordnungText } from "./-bank-daten.ts";
import { type OffeneVorschau, VorschauKnopf, ZuordnungVorschau } from "./-bank-zuordnung-vorschau.tsx";

/*
 * Anzeigeteile der Zuordnung eines Bankumsatzes (AllocationPanel in -bank-zuordnung.tsx): Kopf mit dem Umsatz, die
 * bisherigen Zuordnungen, der beste Treffer und der Vorschlag ohne Rechnung.
 */

const appRoute = getRouteApi("/_app");

type Direct = NonNullable<Detail["direct"]>;
type Counterpart = NonNullable<Direct["counterpart"]>;

export function UmsatzKopf({ tx }: { tx: Detail["transaction"] }) {
  return (
    <section aria-label="Umsatzdetails" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="small muted">Ausgewählter Umsatz</div>
      <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{tx.counterpartyName || "–"}</h2>
      <div className="amount" style={{ fontSize: 24, fontWeight: 600, color: tx.amount > 0 ? "var(--accent-ink)" : undefined }}>
        {tx.amount > 0 ? "+" : "−"}
        {formatEuro(Math.abs(tx.amount))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
        <Field label="Buchungsdatum">{(control) => <input {...control} disabled value={formatDate(tx.bookingDate)} />}</Field>
        <Field label="Wertstellung">{(control) => <input {...control} disabled value={tx.valueDate ? formatDate(tx.valueDate) : "–"} />}</Field>
      </div>
      <Field label={tx.amount > 0 ? "Sender" : "Empfänger"}>{(control) => <input {...control} disabled value={tx.counterpartyName || "–"} />}</Field>
      <Field label="IBAN der Gegenpartei">
        {(control) => (
          <input
            {...control}
            className="mono"
            spellCheck={false}
            autoCapitalize="off"
            disabled
            value={tx.counterpartyIban?.replace(/(.{4})/g, "$1 ").trim() || "–"}
          />
        )}
      </Field>
      <Field label="Verwendungszweck">
        {(control) => (
          <textarea {...control} className="autogrow" rows={1} style={{ minHeight: 0, maxHeight: "none", resize: "none" }} disabled value={tx.purpose || "–"} />
        )}
      </Field>
      {tx.bankReference && <Field label="Bankreferenz">{(control) => <input {...control} disabled value={tx.bankReference ?? ""} />}</Field>}
      {tx.open !== 0 && tx.open !== tx.amount && <div className="small">Noch offen: {formatEuro(Math.abs(tx.open))}</div>}
    </section>
  );
}

/** Teile einer Aufteilung werden nur zusammen aufgehoben: Knopf nur am ersten Teil */
function ersteTeile(allocations: Allocation[]): Set<string> {
  const firstOfSplit = new Set<string>();
  const seenSplits = new Set<string>();
  for (const a of allocations) {
    if (a.splitId && !seenSplits.has(a.splitId)) {
      seenSplits.add(a.splitId);
      firstOfSplit.add(a.id);
    }
  }
  return firstOfSplit;
}

export function ZuordnungenListe({
  allocations,
  gesellschaft,
  busy,
  onAufheben,
}: {
  allocations: Allocation[];
  gesellschaft: boolean;
  busy: boolean;
  onAufheben: (a: Allocation) => void;
}) {
  // Je Öffnen ein neuer Lauf: Wer gleich nach Escape wieder öffnet, ersetzt den hinausfahrenden Dialog (wie overlayRun)
  const [vorschau, setVorschau] = useState<(OffeneVorschau & { lauf: number }) | null>(null);
  const lauf = useRef(0);
  if (allocations.length === 0) return null;
  const firstOfSplit = ersteTeile(allocations);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="section-label">Zugeordnet</div>
      {allocations.map((a) => (
        <div key={a.id} className="history-row">
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <ZuordnungName a={a} gesellschaft={gesellschaft} />
            <span className="small muted">
              {a.reversed ? "aufgehoben" : a.splitId ? `${a.amount < 0 ? "−" : "+"}${formatEuro(Math.abs(a.amount))}` : formatEuro(Math.abs(a.amount))}
              {a.splitId ? " · Teil einer Aufteilung" : ""}
              {a.reassignsId && a.date && ` · neu zugeordnet zum ${formatDate(a.date)}`}
            </span>
            {a.buchungen.length > 0 && (
              <span className="small">
                <BuchungLinks buchungen={a.buchungen} />
              </span>
            )}
          </div>
          {/* Knöpfe am Ende der Zeile: erst Aufheben, dann der Symbolknopf (DESIGN.md › Reihenfolge der Knöpfe) */}
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            {!a.reversed && (!a.splitId || firstOfSplit.has(a.id)) && (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => onAufheben(a)} disabled={busy}>
                {a.splitId ? "Aufteilung aufheben" : "Aufheben"}
              </button>
            )}
            <VorschauKnopf a={a} titel={zuordnungText(a, gesellschaft)} onOpen={(offen) => setVorschau({ ...offen, lauf: ++lauf.current })} />
          </div>
        </div>
      ))}
      {vorschau && <ZuordnungVorschau key={vorschau.lauf} offen={vorschau} onClose={() => setVorschau((akt) => (akt?.lauf === vorschau.lauf ? null : akt))} />}
    </div>
  );
}

/** Text der Zuordnung; mit Rechnung oder Beleg ein Link dorthin (#2187), aufgehoben durchgestrichen */
function ZuordnungName({ a, gesellschaft }: { a: Allocation; gesellschaft: boolean }) {
  const rolle = appRoute.useRouteContext().user.role;
  const ziel = vorgangZumBeleg(a);
  const text = zuordnungText(a, gesellschaft);
  return (
    <span style={{ textDecoration: a.reversed ? "line-through" : undefined }}>
      {ziel ? (
        <VorgangLink vorgang={ziel} rolle={rolle}>
          {text}
        </VorgangLink>
      ) : (
        text
      )}
    </span>
  );
}

export function BesterTreffer({ best }: { best: Detail["suggestions"][number] }) {
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="section-label">Bester Treffer</div>
      <div className="match-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontWeight: 600 }}>{best.item.type === "document" ? `Beleg ${best.item.partyName}` : itemLabel(best.item)}</span>
            <span className="small muted">
              {best.item.type === "ustva"
                ? `${best.item.open < 0 ? "fällig" : "Erstattung ab"} ${formatDate(best.item.date)}`
                : `vom ${formatDate(best.item.date)}`}
              {best.item.dueDate && best.item.type !== "ustva" ? ` · fällig ${formatDate(best.item.dueDate)}` : ""}
              {best.item.type === "document" && best.item.number ? ` · ${best.item.number}` : ""}
            </span>
          </div>
          <span className="amount">{formatEuro(Math.abs(best.item.open))}</span>
        </div>
        <ul className="reasons">
          {best.reasons.map((reason) => (
            <li key={reason}>
              <Icon name="check" size={16} />
              {reason}
            </li>
          ))}
        </ul>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        {best.item.type === "invoice"
          ? "Deckt die Zahlung den offenen Betrag, gilt die Rechnung als bezahlt (Bank an Forderungen). Bei Ist-Versteuerung wird die Umsatzsteuer anteilig mit der Zahlung fällig."
          : best.item.type === "ustva"
            ? "Bucht wie „Umsatzsteuer an das Finanzamt“ (Umsatzsteuer-Vorauszahlungen), mit Bezug auf die Voranmeldung."
            : "Bucht Verbindlichkeiten an Bank."}
      </p>
    </div>
  );
}

export function DirektVorschlagKarte({
  direct,
  directKinds,
  busy,
  partners,
  onTransit,
}: {
  direct: Direct;
  directKinds: Data["directKinds"];
  busy: boolean;
  partners: Data["gbrPartners"];
  onTransit: (counterpart: Counterpart, partnerNumber?: number) => void;
}) {
  const { kontenrahmen } = appRoute.useRouteContext();
  const counterpart = direct.counterpart;
  const partner = useGbrPartnerFeld(partners);
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="section-label">Vorschlag ohne Rechnung</div>
      <div className="match-card">
        <span style={{ fontWeight: 600 }}>{vorschlagTitel(direct, kontenrahmen) ?? directKinds.find((k) => k.value === direct.kind)?.label}</span>
        <ul className="reasons">
          {direct.reasons.map((reason) => (
            <li key={reason}>
              <Icon name="check" size={16} />
              {reason}
            </li>
          ))}
        </ul>
      </div>
      {counterpart && (
        <>
          <form
            ref={partner.form}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (partner.check()) onTransit(counterpart, partner.partnerNumber);
            }}
          >
            {partner.feld}
            <button type="submit" className="btn" disabled={busy}>
              Beide Seiten als Geldtransit buchen
            </button>
          </form>
          <span className="small muted">
            Geld zwischen deinen eigenen Konten: Gegenbuchung vom {formatDate(counterpart.bookingDate)} über {formatEuro(Math.abs(counterpart.amount))} auf dem
            anderen Konto
            {counterpart.payoutIds?.length ? ` (Auszahlung aus ${counterpart.payoutIds.length + 1} Teilen)` : ""}; alles wird in einem Schritt zugeordnet.
          </span>
        </>
      )}
    </div>
  );
}
