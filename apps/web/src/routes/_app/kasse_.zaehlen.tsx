import {
  CASH_COINS,
  CASH_NOTES,
  CASH_VALUES,
  cashDenominationText,
  cashDifferenceText,
  type CashPieces,
  cashPiecesTotal,
  type Cents,
  formatCurrency,
  formatEuro,
  MAX_CASH_PIECES,
} from "@haben/core";
import { Link, createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type KeyboardEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { VerlassenNachfragen } from "../../components/VerlassenNachfragen.tsx";
import { formatDate } from "../../lib/format.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { useFokusNachSperre } from "../../lib/use-fokus-nach-sperre.ts";
import { type FieldErrors, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { createCashCountFn, getCashCountForm } from "../../server/functions/cash.ts";
import styles from "../../styles/kasse.css?url";

export const Route = createFileRoute("/_app/kasse_/zaehlen")({
  loader: () => getCashCountForm(),
  head: () => ({ meta: [{ title: tabTitel("Kasse zählen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: KasseZaehlen,
});

/** Eingetragene Anzahl je Wert, als Text wie im Feld */
type Eingaben = Record<Cents, string>;

/** Leer zählt als 0; null, wenn der Text keine Anzahl ist */
function anzahl(text = ""): number | null {
  const wert = text.trim();
  if (wert === "") return 0;
  return /^\d+$/.test(wert) && Number(wert) <= MAX_CASH_PIECES ? Number(wert) : null;
}

/** Summe der eingetragenen Anzahlen; null, solange eine davon keine Anzahl ist */
function summe(werte: readonly Cents[], eingaben: Eingaben): Cents | null {
  const pieces: CashPieces[] = [];
  for (const value of werte) {
    const count = anzahl(eingaben[value]);
    if (count === null) return null;
    pieces.push({ value, count });
  }
  return cashPiecesTotal(pieces);
}

const nichtsEingetragen = (eingaben: Eingaben) => CASH_VALUES.every((value) => (eingaben[value] ?? "").trim() === "");

function zaehlFehler(eingaben: Eingaben): FieldErrors<string> {
  const leer = nichtsEingetragen(eingaben);
  return Object.fromEntries(
    CASH_VALUES.map((value, i) => {
      if (leer && i === 0) return [value, "Trage mindestens eine Anzahl ein, bei leerer Kasse eine 0."];
      return [value, anzahl(eingaben[value]) === null ? `Trage eine ganze Zahl bis ${MAX_CASH_PIECES} ein.` : null];
    }),
  );
}

/** Enter geht wie am Ziffernblock gewohnt ins nächste Feld, statt eine halbe Zählung unveränderbar zu speichern */
function weiterMitEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== "Enter") return;
  event.preventDefault();
  const felder = [...(event.currentTarget.form?.querySelectorAll("input") ?? [])];
  const naechstes = felder[felder.indexOf(event.currentTarget) + 1];
  naechstes?.focus();
  // Wie mit Tab: Tippen ersetzt den Inhalt, statt Ziffern anzuhängen
  naechstes?.select();
}

const betrag = (cents: Cents | null) => (cents === null ? "–" : formatEuro(cents));

function KasseZaehlen() {
  const { expected, missingCount, missingDocuments } = Route.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const create = useServerFn(createCashCountFn);
  const { busy, notice, run } = useAction();
  useFokusNachSperre(busy);
  const [eingaben, setEingaben] = useState<Eingaben>({});
  const [bemerkung, setBemerkung] = useState("");
  const pruefung = useSubmitCheck(zaehlFehler(eingaben));

  async function speichern(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    const pieces = CASH_VALUES.map((value) => ({ value, count: anzahl(eingaben[value]) ?? 0 })).filter((p) => p.count > 0);
    const gespeichert = await run(() => create({ data: { pieces, expected, note: bemerkung } }));
    if (gespeichert) await navigate({ to: "/kasse", ignoreBlocker: true });
    // Hat eine Buchung den Bestand geändert, zeigt der Vergleich danach den neuen
    else await router.invalidate();
  }

  const gruppe = (titel: string, werte: readonly Cents[]) => (
    <Gruppe
      titel={titel}
      werte={werte}
      eingaben={eingaben}
      fehler={pruefung.error}
      onAnzahl={(value, text) => setEingaben((bisher) => ({ ...bisher, [value]: text }))}
    />
  );

  return (
    <>
      <VerlassenNachfragen geaendert={!nichtsEingetragen(eingaben) || bemerkung.trim() !== ""} />
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/kasse">Kasse</Link>
          </div>
          <h1>Kasse zählen</h1>
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Zähle das Bargeld und trage je Schein und Münze die Anzahl ein. Haben vergleicht die Summe mit dem Kassenbuch und speichert die Zählung als Protokoll.
      </p>
      <form noValidate ref={pruefung.form} onSubmit={speichern} aria-label="Kasse zählen">
        <fieldset className="fieldset-plain zaehlen" disabled={busy}>
          <section className="card" aria-labelledby="zaehlen-geld">
            <h2 id="zaehlen-geld" style={{ margin: 0, fontSize: 16 }}>
              Scheine und Münzen
            </h2>
            <div className="zaehlen-gruppen">
              {gruppe("Scheine", CASH_NOTES)}
              {gruppe("Münzen", CASH_COINS)}
            </div>
          </section>
          <section className="card" aria-labelledby="zaehlen-vergleich">
            <h2 id="zaehlen-vergleich" style={{ margin: 0, fontSize: 16 }}>
              Vergleich mit dem Kassenbuch
            </h2>
            <Vergleich gezaehlt={nichtsEingetragen(eingaben) ? null : summe(CASH_VALUES, eingaben)} bestand={expected} />
            {missingCount > 0 && <FehlendeBelege anzahl={missingCount} belege={missingDocuments} />}
            <Field label="Bemerkung (optional)" hint="Steht im Protokoll.">
              {(control) => (
                <input
                  {...control}
                  value={bemerkung}
                  onChange={(e) => setBemerkung(e.target.value)}
                  maxLength={300}
                  placeholder="z. B. Ursache der Differenz"
                />
              )}
            </Field>
            <p className="small muted" style={{ margin: 0 }}>
              Haben speichert Zeitpunkt und dein Benutzerkonto. Die Zählung lässt sich danach nicht ändern oder löschen. Die Differenz bucht Haben nicht.
            </p>
            <NoticeBanner notice={notice} />
            <div className="actions">
              <Link to="/kasse" className="btn">
                Abbrechen
              </Link>
              <button type="submit" className="btn btn-primary" aria-describedby="zaehlen-ergebnis">
                Zählung speichern
              </button>
            </div>
          </section>
        </fieldset>
      </form>
    </>
  );
}

/** Scheine oder Münzen: je Wert ein Feld für die Anzahl, daneben der Betrag, darunter die Summe */
function Gruppe({
  titel,
  werte,
  eingaben,
  fehler,
  onAnzahl,
}: {
  titel: string;
  werte: readonly Cents[];
  eingaben: Eingaben;
  fehler: (key: string) => string | undefined;
  onAnzahl: (value: Cents, text: string) => void;
}) {
  return (
    <fieldset className="fieldset-plain">
      <legend>{titel}</legend>
      <div className="zaehlen-zeile small muted" aria-hidden="true">
        <span>Wert</span>
        <span className="num">Anzahl</span>
        <span className="num">Betrag</span>
      </div>
      {werte.map((value) => {
        const id = `anzahl-${value}`;
        const text = eingaben[value] ?? "";
        const count = anzahl(text);
        const meldung = fehler(String(value));
        return (
          <div key={value} className="zaehlen-zeile">
            <label htmlFor={id}>
              <span className="visually-hidden">Anzahl </span>
              {cashDenominationText(value)}
            </label>
            <input
              id={id}
              className="zeilen-feld num"
              inputMode="numeric"
              enterKeyHint="next"
              autoComplete="off"
              placeholder="0"
              value={text}
              onChange={(e) => onAnzahl(value, e.target.value)}
              onKeyDown={weiterMitEnter}
              aria-invalid={meldung ? true : undefined}
              aria-describedby={meldung ? `${id}-fehler` : undefined}
            />
            <span className={count ? "num" : "num muted"}>{betrag(count === null ? null : count * value)}</span>
            {meldung && (
              <span id={`${id}-fehler`} className="field-error">
                {meldung}
              </span>
            )}
          </div>
        );
      })}
      <div className="zaehlen-summe">
        <span>Summe {titel}</span>
        <span className="num">{betrag(summe(werte, eingaben))}</span>
      </div>
    </fieldset>
  );
}

function Vergleich({ gezaehlt, bestand }: { gezaehlt: Cents | null; bestand: Cents }) {
  const differenz = gezaehlt === null ? null : gezaehlt - bestand;
  return (
    <dl id="zaehlen-ergebnis" className="facts zaehlen-ergebnis">
      <dt>Gezählt</dt>
      <dd className="kpi-value">{betrag(gezaehlt)}</dd>
      <dt>Bestand laut Kassenbuch</dt>
      <dd className="num">{formatEuro(bestand)}</dd>
      <dt>Differenz{differenz !== null && ` (${cashDifferenceText(differenz)})`}</dt>
      <dd className={differenz !== null && differenz < 0 ? "kpi-value betrag-negativ" : "kpi-value"}>{betrag(differenz)}</dd>
    </dl>
  );
}

type Form = Awaited<ReturnType<typeof getCashCountForm>>;

/** Bar bezahlte Belege, die im Bestand noch fehlen: Sie können die Differenz erklären */
function FehlendeBelege({ anzahl, belege }: { anzahl: number; belege: Form["missingDocuments"] }) {
  const weitere = anzahl - belege.length;
  return (
    <div className="banner banner-info">
      <div>
        <strong>{anzahl === 1 ? "1 bar bezahlter Beleg ist noch nicht gebucht" : `${anzahl} bar bezahlte Belege sind noch nicht gebucht`}</strong>
        {belege.map((b) => (
          <div key={b.id} style={{ overflowWrap: "anywhere" }}>
            <Link to="/belege/$id" params={{ id: b.id }}>
              {b.supplierName || b.filename}
            </Link>
            {b.documentDate && `, ${formatDate(b.documentDate)}`}
            {b.gross !== null && `, ${formatCurrency(b.gross, b.currency)}`}
            {b.status === "wartend" && ", wartet auf den Umrechnungskurs"}
          </div>
        ))}
        {weitere > 0 && <div>und {weitere} weitere</div>}
        <div className="small">
          {anzahl === 1
            ? "Er fehlt im Kassenbuch und kann die Differenz erklären. Buche ihn zuerst und zähle danach."
            : "Sie fehlen im Kassenbuch und können die Differenz erklären. Buche sie zuerst und zähle danach."}
          {belege.some((b) => b.status === "wartend") && " In Fremdwährung geht das, sobald der Umrechnungskurs da ist."}
        </div>
      </div>
    </div>
  );
}
