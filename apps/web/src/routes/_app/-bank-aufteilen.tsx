import { amountError, formatDecimal, parseEuro, type DirectBooking } from "@haben/core";
import { useState } from "react";
import { BEZUGSJAHR_FEHLER, steuerangabe, steuerWahlFuer, type SteuerOptionen, type SteuerWahl } from "../../components/SteuerFelder.tsx";
import { darlehenWahlFuer, type DarlehenOptionen, type DarlehenWahl } from "../../components/DarlehenFelder.tsx";
import { kategorieWahlFuer, steuerfreieKategorieFehler, type KategorieOptionen, type KategorieWahl } from "../../components/KategorieFelder.tsx";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { Field } from "../../components/Field.tsx";
import { GbrPartnerSelect } from "../../components/GbrPartnerSelect.tsx";
import { Icon } from "../../components/Icon.tsx";
import { type Data, type Detail, itemTarget } from "./-bank-daten.ts";
import { SplitTargetField, ZielFelder, signed } from "./-bank-aufteilen-felder.tsx";
import { ReassignmentField, reassignmentError, reassignmentId } from "./-bank-wiederzuordnung.tsx";
import { AddButton } from "../../components/AddButton.tsx";

export { signed };

export type SplitTarget = Detail["splitCandidates"][number];

/** Höchstzahl der Teile, wie `splitSchema` in server/modules/bank/allocation.ts */
const MAX_TEILE = 20;

type SplitTargetPart =
  | { kind: "invoice"; invoiceId: string; amount: number }
  | { kind: "document"; documentId: string; amount: number }
  | { kind: "ustva"; vatReturnId: string; amount: number }
  | { kind: "steuer"; amount: number; steuer: NonNullable<ReturnType<typeof steuerangabe>> }
  | { kind: "darlehen"; amount: number; darlehen: DarlehenWahl }
  | { kind: "kategorie"; amount: number; kategorie: KategorieWahl }
  | { kind: DirectBooking; amount: number };

export type SplitPart = SplitTargetPart & { reassignsId?: string | null; partnerNumber?: number };

export interface SplitRow {
  key: number;
  /** "invoice:<id>", "document:<id>", eine Buchungsart ohne Beleg oder "steuer" */
  target: string;
  amount: string;
  reassignment?: string;
  partnerNumber?: number;
  /** Nur bei "steuer": Steuerart, Bezugsjahr und Teil */
  steuer: SteuerWahl;
  /** Nur bei "darlehen": Darlehen und Teil der Rate */
  darlehen: DarlehenWahl;
  /** Nur bei "kategorie": Kategorie und Steuersatz */
  kategorie: KategorieWahl;
}

export let nextSplitKey = 1;

/** Gegenposten einer Aufteilung mit seinem offenen Betrag, etwa eine Korrektur der Rechnung (#1398) */
type Gegenposten = Pick<SplitTarget, "type" | "id" | "open">;

/**
 * Startzeilen: der gewählte Posten und der Rest, sonst der ganze offene Betrag und eine leere zweite Zeile. Mit
 * Gegenposten (Korrekturen der Rechnung, #1398) steht statt des Rests je Gegenposten eine Zeile über seinen offenen Betrag.
 */
function startWahl(tx: Detail["transaction"], steuer: SteuerOptionen, darlehen: DarlehenOptionen, kategorie: KategorieOptionen) {
  return {
    steuer: steuerWahlFuer(steuer, tx.bookingDate),
    darlehen: darlehenWahlFuer(darlehen, tx.amount),
    kategorie: kategorieWahlFuer(kategorie, tx.amount),
  };
}

function startZeilen(
  tx: Detail["transaction"],
  initial: SplitTarget | undefined,
  zweiteZeile: string,
  start: Pick<SplitRow, "steuer" | "darlehen" | "kategorie">,
  gegenposten: readonly Gegenposten[],
): SplitRow[] {
  if (initial && gegenposten.length > 0) {
    return [
      { key: nextSplitKey++, target: `${initial.type}:${initial.id}`, amount: signed(initial.open), ...start },
      ...gegenposten.map((g) => ({ key: nextSplitKey++, target: `${g.type}:${g.id}`, amount: signed(g.open), ...start })),
    ];
  }
  return initial
    ? [
        { key: nextSplitKey++, target: `${initial.type}:${initial.id}`, amount: signed(initial.open), ...start },
        { key: nextSplitKey++, target: zweiteZeile, amount: signed(tx.open - initial.open), ...start },
      ]
    : [
        { key: nextSplitKey++, target: "", amount: signed(tx.open), ...start },
        { key: nextSplitKey++, target: zweiteZeile, amount: "", ...start },
      ];
}

/** Je Teil Ziel, Betrag und Bezugsjahr; was zur Summe fehlt, steht am Betrag des letzten Teils */
export function teilFehler(
  rows: SplitRow[],
  parsed: (number | null)[],
  rest: number,
  open: number,
  sources: Detail["reassignment"] = [],
  gbr = false,
  privatKonto = false,
  buchungstag?: string,
): Record<string, string | null> {
  return Object.fromEntries(
    rows.flatMap((r, i) => [
      [
        `ziel-${r.key}`,
        !r.target ? "Wähle, wohin der Teil gebucht wird." : r.target === "darlehen" && !r.darlehen.loanId ? "Noch kein Darlehen angelegt." : null,
      ],
      [
        `betrag-${r.key}`,
        parsed[i] === null
          ? amountError("den Betrag", -12_050)
          : parsed[i] === 0
            ? "Der Betrag darf nicht 0 sein."
            : r.target === "kategorie" && r.kategorie.kategorie === "steuerfrei" && (parsed[i] ?? 0) < 0
              ? "Wähle für diese Kategorie einen Zahlungseingang."
              : i === rows.length - 1 && rest !== 0
                ? // rest mit dem Vorzeichen des Umsatzes fehlt noch, mit dem anderen ist zu viel verteilt
                  Math.sign(rest) === Math.sign(open)
                  ? `Zusammen fehlen noch ${signed(rest)} €.`
                  : `Zusammen sind ${formatDecimal(Math.abs(rest))} € zu viel verteilt.`
                : null,
      ],
      [`partner-${r.key}`, gbr && privatJeTeil(privatKonto, r) && !r.partnerNumber ? "Wähle einen Gesellschafter." : null],
      [`jahr-${r.key}`, r.target === "steuer" && !steuerangabe(r.steuer) ? BEZUGSJAHR_FEHLER : null],
      [`herkunft-${r.key}`, reassignmentError(sources, parsed[i] ?? null, r.reassignment)],
      ...Object.entries(steuerfreieKategorieFehler(r.target === "kategorie" ? r.kategorie : undefined, parsed[i] ?? null, buchungstag)).map(
        ([feld, hinweis]) => [`${feld}-${r.key}`, hinweis],
      ),
    ]),
  ) as Record<string, string | null>;
}

function privatJeTeil(privatKonto: boolean, row: SplitRow) {
  return privatKonto || row.target === "privat";
}

function toPart(row: SplitRow, amount: number): SplitPart {
  const [type, id] = row.target.split(":");
  if (id) return itemTarget(type, id, amount);
  const angabe = steuerangabe(row.steuer);
  if (row.target === "steuer" && angabe) return { kind: "steuer", amount, steuer: angabe };
  if (row.target === "darlehen") return { kind: "darlehen", amount, darlehen: row.darlehen };
  if (row.target === "kategorie") return { kind: "kategorie", amount, kategorie: row.kategorie };
  return { kind: row.target as DirectBooking, amount };
}

function teilFuerBuchung(row: SplitRow, amount: number, detail: Pick<Detail, "privatKonto" | "reassignment">): SplitPart {
  return {
    ...toPart(row, amount),
    partnerNumber: privatJeTeil(detail.privatKonto, row) ? row.partnerNumber : undefined,
    reassignsId: reassignmentId(row.reassignment, detail.reassignment, amount),
  };
}

/** Splitbuchung: den offenen Teil eines Umsatzes auf mehrere Ziele verteilen, Vorzeichen wie auf dem Konto */
export function SplitForm({
  tx,
  initial,
  gegenposten,
  splitCandidates,
  reassignmentDetail,
  gesellschaft,
  gbrPartners,
  directKinds,
  steuerOptionen,
  darlehenOptionen,
  kategorieOptionen,
  busy,
  onCancel,
  onSubmit,
}: {
  tx: Detail["transaction"];
  initial: SplitTarget | undefined;
  /** Ziele der weiteren Zeilen statt der Bankgebühren, etwa die Korrekturen der Rechnung */
  gegenposten?: readonly Gegenposten[];
  splitCandidates: SplitTarget[];
  reassignmentDetail: Pick<Detail, "transaction" | "reassignment" | "allocations" | "privatKonto">;
  gesellschaft: boolean;
  gbrPartners?: Data["gbrPartners"];
  directKinds: Data["directKinds"];
  steuerOptionen: SteuerOptionen;
  darlehenOptionen: DarlehenOptionen;
  kategorieOptionen: KategorieOptionen;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (parts: SplitPart[]) => void;
}) {
  const start = startWahl(tx, steuerOptionen, darlehenOptionen, kategorieOptionen);
  // Fehlen die Bankgebühren im Angebot (privates Konto), startet die zweite Zeile leer (#873)
  const zweiteZeile = directKinds.some((k) => k.value === "gebuehren") ? "gebuehren" : "";
  const [rows, setRows] = useState<SplitRow[]>(() => startZeilen(tx, initial, zweiteZeile, start, gegenposten ?? []));

  const parsed = rows.map((r) => parseEuro(r.amount));
  const sum = parsed.reduce<number>((s, p) => s + (p ?? 0), 0);
  const rest = tx.open - sum;
  const sources = reassignmentDetail.reassignment;
  const { form, error, check } = useSubmitCheck(
    teilFehler(rows, parsed, rest, tx.open, sources, Boolean(gbrPartners), reassignmentDetail.privatKonto, tx.bookingDate),
  );

  function update(key: number, patch: Partial<SplitRow>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  return (
    <form
      ref={form}
      className="stack"
      style={{ gap: 10 }}
      aria-label="Umsatz aufteilen"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!check()) return;
        onSubmit(rows.map((row, i) => teilFuerBuchung(row, parsed[i]!, reassignmentDetail)));
      }}
    >
      <div className="section-label">Aufteilen</div>
      <p className="small muted" style={{ margin: 0 }}>
        Beträge mit Vorzeichen wie auf dem Konto: Zahlungseingänge positiv, Gebühren und Ausgänge negativ. Zusammen ergeben die Teile den offenen Betrag von{" "}
        {signed(tx.open)} €; jeder Teil wird einzeln gebucht.
      </p>
      {rows.map((row, index) => (
        <div key={row.key} className="split-row">
          <SplitTargetField
            index={index}
            target={row.target}
            candidates={splitCandidates}
            directKinds={directKinds}
            error={error(`ziel-${row.key}`)}
            onChange={(target, item) => update(row.key, item ? { target, amount: signed(item.open) } : { target })}
          />
          <Field label="Betrag" error={error(`betrag-${row.key}`)}>
            {(control) => (
              <input
                {...control}
                className="amount"
                inputMode="decimal"
                value={row.amount}
                placeholder="-0,00"
                onChange={(e) => update(row.key, { amount: e.target.value })}
                style={{ textAlign: "right" }}
              />
            )}
          </Field>
          {rows.length > 2 && (
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-danger"
              aria-label={`Teil ${index + 1} entfernen`}
              onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
            >
              <Icon name="close" size={16} />
            </button>
          )}
          {sources.length > 0 && (
            <div style={{ gridColumn: "1 / -1" }}>
              <ReassignmentField
                detail={reassignmentDetail}
                amount={parsed[index] ?? null}
                value={row.reassignment}
                error={error(`herkunft-${row.key}`)}
                gesellschaft={gesellschaft}
                onChange={(reassignment) => update(row.key, { reassignment })}
              />
            </div>
          )}
          {gbrPartners && privatJeTeil(reassignmentDetail.privatKonto, row) && (
            <div style={{ gridColumn: "1 / -1" }}>
              <GbrPartnerSelect
                ariaLabel={`Gesellschafter für Teil ${index + 1}`}
                partners={gbrPartners}
                value={row.partnerNumber}
                onChange={(partnerNumber) => update(row.key, { partnerNumber })}
                error={error(`partner-${row.key}`)}
              />
            </div>
          )}
          <ZielFelder
            row={row}
            amount={parsed[index] ?? null}
            optionen={{ steuer: steuerOptionen, darlehen: darlehenOptionen, kategorie: kategorieOptionen }}
            buchungstag={tx.bookingDate}
            error={(feld) => error(`${feld}-${row.key}`)}
            update={(patch) => update(row.key, patch)}
          />
        </div>
      ))}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        {/* Bei der Höchstzahl steht die Grenze an der Stelle des Knopfs (DESIGN.md, Gesperrte Knöpfe) */}
        {rows.length < MAX_TEILE ? (
          <AddButton flush onClick={() => setRows((prev) => [...prev, { key: nextSplitKey++, target: "", amount: rest !== 0 ? signed(rest) : "", ...start }])}>
            Teil hinzufügen
          </AddButton>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            Höchstens {MAX_TEILE} Teile.
          </p>
        )}
        <span className="small" aria-live="polite">
          {rest === 0 ? "Teile ergeben den Umsatz." : `Noch zu verteilen: ${signed(rest)} €`}
        </span>
      </div>
      <div className="actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" style={{ flexGrow: 1 }} disabled={busy}>
          Aufteilen und buchen
        </button>
      </div>
    </form>
  );
}
