import { ALLE_KUNDEN, ALLE_PLANPOSTEN, SZENARIO_TAGE, SZENARIO_TAGE_MAX, formatEuro, type NachDemEnde, type Planposten, type Szenario } from "@haben/core";
import { useState } from "react";
import { searchOptions } from "../lib/combobox.ts";
import { formatDate } from "../lib/format.ts";
import type { PlanpostenStand } from "../server/modules/liquiditaet/index.ts";
import { Combobox } from "./Combobox.tsx";
import { Field } from "./Field.tsx";
import { planpostenTermine } from "./PlanpostenKarte.tsx";
import { Select } from "./Select.tsx";

/*
 * Szenario der Liquiditätsvorschau: „Kunde zahlt N Tage später“ (#2539) und „ohne diesen Planposten“ (#2760). Auswahl und Satz
 * über der Kurve, der sagt, was gerade gerechnet wird. Gespeichert wird nichts, die Wahl steht in der Adresse.
 */

interface Kunde {
  id: string;
  name: string;
}

const KEIN_SZENARIO: Kunde = { id: "", name: "Ohne Szenario" };
const ALLE: Kunde = { id: ALLE_KUNDEN, name: "Alle Kunden" };

/** Name in Auswahl und Satz; ein Link kann einen Kunden nennen, der in dieser Ansicht keine Eingänge hat */
export function szenarioKunde(kunden: readonly Kunde[], id: string): string {
  return [ALLE, ...kunden].find((k) => k.id === id)?.name ?? "Kunde ohne Eingänge";
}

/** Getippte Tage; null, wenn es keine ganze Zahl von 1 bis 365 ist */
export function szenarioTage(text: string): number | null {
  const tage = /^\d{1,3}$/.test(text.trim()) ? Number(text) : 0;
  return tage >= 1 && tage <= SZENARIO_TAGE_MAX ? tage : null;
}

export function SzenarioWahl({
  kunden,
  kunde,
  tage,
  onChange,
}: {
  kunden: readonly Kunde[];
  kunde: string | undefined;
  tage: number;
  onChange: (szenario: Szenario | null) => void;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const auswahl = [KEIN_SZENARIO, ALLE, ...kunden];
  return (
    <div className="liq-szenario-wahl">
      <Field label="Szenario: Kunde zahlt später">
        {(control) => (
          <Combobox
            {...control}
            value={query ?? (kunde ? szenarioKunde(kunden, kunde) : KEIN_SZENARIO.name)}
            onInput={setQuery}
            search={() => searchOptions(auswahl, query ?? "", (k) => [k.name])}
            describe={(k) => ({ key: k.id, label: k.name, selected: k.id === (kunde ?? "") })}
            onPick={(k) => {
              setQuery(null);
              onChange(k.id ? { kunde: k.id, tage } : null);
            }}
            noHits="Kein Kunde mit offenen oder kommenden Eingängen"
            onBlur={() => setQuery(null)}
          />
        )}
      </Field>
      {kunde && <TageFeld tage={tage} onChange={(neu) => onChange({ kunde, tage: neu })} />}
    </div>
  );
}

/** Wer in der Vorschau keinen Termin hat, ändert nichts; der gewählte bleibt, etwa nach einem kürzeren Horizont */
export const weglassbar = (planposten: readonly PlanpostenStand[], wert: string | undefined) => planposten.filter((p) => p.inVorschau || p.id === wert);

/** Einen oder alle Planposten weglassen (#2760): „Was, wenn ich den Laptop nicht kaufe?“ */
export function PlanpostenWeglassen({
  planposten,
  wert,
  onChange,
}: {
  planposten: readonly PlanpostenStand[];
  wert: string | undefined;
  onChange: (id: string | undefined) => void;
}) {
  const auswahl = weglassbar(planposten, wert);
  if (auswahl.length === 0 && !wert) return null;
  return (
    <Field label="Szenario: ohne Planposten">
      {(control) => (
        <Select
          {...control}
          value={wert ?? KEIN_SZENARIO.id}
          options={[
            { value: KEIN_SZENARIO.id, label: "Keinen weglassen" },
            ...(auswahl.length > 1 || wert === ALLE_PLANPOSTEN ? [{ value: ALLE_PLANPOSTEN, label: "Alle Planposten" }] : []),
            // Die Termine unterscheiden zwei mit gleichem Text
            ...auswahl.map((p) => ({ value: p.id, label: p.text, description: planpostenTermine(p) })),
          ]}
          onChange={(id) => onChange(id || undefined)}
        />
      )}
    </Field>
  );
}

/** „ohne Planposten „Laptop““, „ohne Planposten“ für alle */
export function ohnePlanpostenText(planposten: readonly Pick<Planposten, "id" | "text">[], id: string): string {
  const text = planposten.find((p) => p.id === id)?.text;
  return text ? `ohne Planposten „${text}“` : "ohne Planposten";
}

/** Übernimmt beim Verlassen und mit Enter, nicht bei jeder Ziffer: Jede Änderung rechnet die Vorschau neu */
function TageFeld({ tage, onChange }: { tage: number; onChange: (tage: number) => void }) {
  const [text, setText] = useState(String(tage));
  const [error, setError] = useState<string | null>(null);
  const [stand, setStand] = useState(tage);
  // Neue Tage aus der Adresse, auch über „Zurück“: angleichen statt mit key neu aufbauen, sonst ginge der Fokus verloren
  if (stand !== tage) {
    setStand(tage);
    setText(String(tage));
    setError(null);
  }
  const uebernehmen = () => {
    const neu = szenarioTage(text);
    setError(neu === null ? `Ganze Zahl von 1 bis ${SZENARIO_TAGE_MAX}` : null);
    if (neu !== null && neu !== tage) onChange(neu);
  };
  return (
    <Field label="Tage später" error={error}>
      {(control) => (
        <>
          <input
            {...control}
            inputMode="numeric"
            autoComplete="off"
            list="szenario-tage"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={uebernehmen}
            onKeyDown={(e) => e.key === "Enter" && uebernehmen()}
          />
          <datalist id="szenario-tage">
            {SZENARIO_TAGE.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </>
      )}
    </Field>
  );
}

interface SzenarioHinweisProps {
  /** Wer wie viele Tage später zahlt */
  kunde?: { name: string; tage: number } | undefined;
  /** Text aus `ohnePlanpostenText` */
  ohne?: string | undefined;
  bis: string;
  nachDemEnde: NachDemEnde;
}

/** Was das Szenario rechnet und welche Eingänge es über das Ende hinaus schiebt; ohne den Satz wäre der niedrigere Endstand nicht zu erklären */
export function SzenarioHinweis({ kunde, ohne, bis, nachDemEnde }: SzenarioHinweisProps) {
  const { anzahl, betrag } = nachDemEnde;
  return (
    <p className="small">
      Szenario: {[kunde && `${kunde.name}, Zahlung ${kunde.tage} ${kunde.tage === 1 ? "Tag" : "Tage"} später`, ohne].filter(Boolean).join("; ")}.
      {anzahl > 0 &&
        ` ${anzahl === 1 ? "Ein Eingang" : `${anzahl} Eingänge`} über ${formatEuro(betrag)} ${anzahl === 1 ? "kommt" : "kommen"} dadurch erst nach dem ${formatDate(bis)} und ${anzahl === 1 ? "fehlt" : "fehlen"} im Stand am Ende.`}
    </p>
  );
}
