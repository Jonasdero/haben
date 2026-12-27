import {
  BELEGTEXT_PLATZHALTER,
  BELEGTEXT_VORLAGEN,
  belegtextBeispiel,
  belegtextProblem,
  type BelegtextSlug,
  type BelegtextSprache,
} from "@haben/dokumente/belegtexte";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { useAction } from "../lib/use-action.ts";
import type { PlaceholderGroup } from "../lib/placeholders.ts";
import { resetBelegtextSetting, saveBelegtext } from "../server/functions/company.ts";
import { FormDialog } from "./FormDialog.tsx";
import { type MarkenprofilOption, MarkenprofilWahl } from "./MarkenprofilWahl.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { PlaceholderField } from "./PlaceholderField.tsx";
import { Trait } from "./Status.tsx";

type Ueberschreibungen = Record<string, Partial<Record<BelegtextSprache, string>>>;
const SPRACHEN: { id: BelegtextSprache; label: string; kuerzel: string }[] = [
  { id: "de", label: "Deutsch", kuerzel: "DEU" },
  { id: "en", label: "Englisch", kuerzel: "ENG" },
];

const belegtextPlatzhalter: (namen: readonly string[]) => PlaceholderGroup[] = (namen) =>
  namen.length ? [{ label: "Belegtext", items: namen.map((key) => ({ key, label: BELEGTEXT_PLATZHALTER[key]?.label ?? key })) }] : [];

/** Eigene Sätze auf den Belegen aus den Firmendaten; ein Markenprofil (#245) kann sie überschreiben, je Text und Sprache */
export function BelegtexteCard({
  texte: firma,
  markenprofile,
}: {
  texte: Ueberschreibungen;
  markenprofile: (MarkenprofilOption & { belegtexte: Ueberschreibungen })[];
}) {
  const [offen, setOffen] = useState<BelegtextSlug | null>(null);
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const marke = markenprofile.find((p) => p.id === gewaehlt) ?? null;
  const texte = marke?.belegtexte ?? firma;
  /** Was gilt, wenn das Feld leer bleibt: beim Markenprofil der Text für alle Marken, sonst der Standardtext */
  const rueckfall = (eintrag: (typeof BELEGTEXT_VORLAGEN)[number]) => ({ ...eintrag.standard, ...(marke ? firma[eintrag.slug] : {}) });
  const vorlage = BELEGTEXT_VORLAGEN.find((eintrag) => eintrag.slug === offen);
  const eigeneTexte = (id: string) => (Object.keys(markenprofile.find((p) => p.id === id)?.belegtexte ?? {}).length ? "eigene Texte" : undefined);
  return (
    <section className="card" aria-labelledby="belegtexte-heading">
      <h2 id="belegtexte-heading">Belegtexte</h2>
      <p className="small muted">Ein Text wird nur gespeichert, wenn alle Pflichtplatzhalter mindestens einmal vorkommen.</p>
      {(markenprofile.length > 1 || markenprofile.some((p) => Object.keys(p.belegtexte).length > 0)) && (
        <MarkenprofilWahl
          profile={markenprofile}
          value={marke?.id ?? null}
          onChange={setGewaehlt}
          eigenes={eigeneTexte}
          hint={marke ? "Eigene Texte dieses Profils; ohne eigenen steht der Text für alle Marken da" : "Gilt für jedes Profil ohne eigenen Text"}
        />
      )}
      {BELEGTEXT_VORLAGEN.map((eintrag) => (
        <section className="belegtext-eintrag" key={eintrag.slug} aria-labelledby={`belegtext-${eintrag.slug}`}>
          <header className="belegtext-kopf">
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 8px" }}>
              <h3 id={`belegtext-${eintrag.slug}`}>{eintrag.label}</h3>
              {marke?.belegtexte[eintrag.slug] && <Trait>Eigener Text</Trait>}
            </div>
            <code className="belegtext-slug">{eintrag.slug}</code>
          </header>
          <div className="belegtext-sprachen">
            {SPRACHEN.map(({ id, kuerzel }) => (
              <div className="belegtext-sprache" key={id}>
                <span className="small muted">{kuerzel}</span>
                <span className="belegtext-vorschau">{texte[eintrag.slug]?.[id] ?? rueckfall(eintrag)[id]}</span>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-sm belegtext-bearbeiten"
            aria-label={`Text bearbeiten: ${eintrag.label}`}
            onClick={() => setOffen(eintrag.slug)}
          >
            Text bearbeiten
          </button>
        </section>
      ))}
      {vorlage && (
        <FormDialog open title={marke ? `${vorlage.label} · ${marke.name}` : vorlage.label} onClose={() => setOffen(null)}>
          <BelegtextDialog vorlage={vorlage} texte={texte[vorlage.slug]} rueckfall={rueckfall(vorlage)} marke={marke} onClose={() => setOffen(null)} />
        </FormDialog>
      )}
    </section>
  );
}

function BelegtextDialog({
  vorlage,
  texte,
  rueckfall,
  marke,
  onClose,
}: {
  vorlage: (typeof BELEGTEXT_VORLAGEN)[number];
  texte?: Partial<Record<BelegtextSprache, string>>;
  rueckfall: Record<BelegtextSprache, string>;
  /** Markenprofil, dessen Text man bearbeitet; null = für alle Marken */
  marke: MarkenprofilOption | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const speichern = useServerFn(saveBelegtext);
  const zuruecksetzen = useServerFn(resetBelegtextSetting);
  const { busy, notice, run } = useAction();
  const [werte, setWerte] = useState<Record<BelegtextSprache, string>>({ de: texte?.de ?? "", en: texte?.en ?? "" });
  const [feldFehler, setFeldFehler] = useState<Partial<Record<BelegtextSprache, string>>>({});
  const optional = "optionalePlatzhalter" in vorlage ? vorlage.optionalePlatzhalter : [];
  const platzhalter = belegtextPlatzhalter([...vorlage.platzhalter, ...optional]);
  const profil = marke?.id ?? null;
  const speichernUndSchliessen = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fehler = Object.fromEntries(
      SPRACHEN.flatMap(({ id }) => {
        const text = werte[id].trim();
        const problem = text ? belegtextProblem(text, vorlage.slug) : null;
        return problem ? [[id, problem]] : [];
      }),
    ) as Partial<Record<BelegtextSprache, string>>;
    setFeldFehler(fehler);
    if (Object.keys(fehler).length) return;
    void run(async () => {
      for (const { id } of SPRACHEN) {
        const text = werte[id];
        if (!text.trim()) {
          if (texte?.[id] !== undefined) await zuruecksetzen({ data: { slug: vorlage.slug, sprache: id, profil } });
          continue;
        }
        await speichern({ data: { slug: vorlage.slug, sprache: id, text, profil } });
      }
      await router.invalidate();
      onClose();
    }, "Belegtexte gespeichert.");
  };
  return (
    <form noValidate onSubmit={speichernUndSchliessen}>
      <p className="small muted">
        Slug: <code>{vorlage.slug}</code>
      </p>
      <div className="belegtext-platzhalterhinweis">
        <p className="small muted">
          {vorlage.platzhalter.length
            ? "Für diesen Belegtext sind folgende Platzhalter verpflichtend:"
            : "Für diesen Belegtext sind keine Platzhalter erforderlich."}
        </p>
        {vorlage.platzhalter.length > 0 && (
          <p className="small">
            {vorlage.platzhalter.map((name) => (
              <code key={name}>{`{${name}} `}</code>
            ))}
          </p>
        )}
        {optional.length > 0 && (
          <p className="small muted">
            Optional:{" "}
            {optional.map((name) => (
              <code key={name}>{`{${name}} `}</code>
            ))}
          </p>
        )}
      </div>
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <p className="small muted">
          {marke
            ? `Gilt für Belege des Markenprofils „${marke.name}“. Leere ein Sprachfeld und speichere, dann gilt dafür wieder der Text für alle Marken.`
            : "Leere ein Sprachfeld und speichere, um dafür den Standardtext wiederherzustellen."}
        </p>
        {SPRACHEN.map(({ id, label }) => (
          <BelegtextSpracheFeld
            key={`${vorlage.slug}:${id}`}
            label={label}
            standard={rueckfall[id]}
            ziel={marke ? "Text für alle Marken" : "Standard"}
            text={werte[id]}
            error={feldFehler[id]}
            onChange={(text) => {
              setWerte((aktuell) => ({ ...aktuell, [id]: text }));
              setFeldFehler((aktuell) => ({ ...aktuell, [id]: text.trim() ? (belegtextProblem(text.trim(), vorlage.slug) ?? undefined) : undefined }));
            }}
            onReset={() => {
              setWerte((aktuell) => ({ ...aktuell, [id]: "" }));
              setFeldFehler((aktuell) => ({ ...aktuell, [id]: undefined }));
            }}
            platzhalter={platzhalter}
            beispiel={belegtextBeispiel(werte[id] || rueckfall[id], id)}
          />
        ))}
      </fieldset>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern und schließen
        </button>
      </div>
    </form>
  );
}

function BelegtextSpracheFeld({
  label,
  standard,
  ziel,
  text,
  error,
  onChange,
  onReset,
  platzhalter,
  beispiel,
}: {
  label: string;
  standard: string;
  /** Was nach dem Zurücksetzen gilt, für den Knopf */
  ziel: string;
  text: string;
  error?: string;
  onChange: (text: string) => void;
  onReset: () => void;
  platzhalter: PlaceholderGroup[];
  beispiel: string;
}) {
  return (
    <section className="belegtext-sprache-editor" aria-label={label}>
      <PlaceholderField
        label={label}
        placeholders={platzhalter}
        value={text}
        error={error}
        hint={
          <>
            Beispiel: <span className="mono">{beispiel}</span>
          </>
        }
      >
        {(control) => <textarea {...control} rows={3} value={text} maxLength={300} placeholder={standard} onChange={(event) => onChange(event.target.value)} />}
      </PlaceholderField>
      <button type="button" className="btn btn-sm" onClick={onReset} disabled={!text.trim()}>
        {label} auf {ziel} zurücksetzen
      </button>
    </section>
  );
}
