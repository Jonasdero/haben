import { type Bewirtungsangaben, bewirtungshoeheText, fehlendeBewirtungsangaben } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import { Accordion } from "../../../components/Accordion.tsx";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { Field } from "../../../components/Field.tsx";
import { EinklappAbschnitt } from "../../../components/firma/EinklappAbschnitt.tsx";
import { type HistoryEntry, HistoryList } from "../../../components/HistoryList.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { formatDate, formatDateTime } from "../../../lib/format.ts";
import { type FieldErrors, useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { confirmHospitalityFn } from "../../../server/functions/beleg-bewirtung.ts";
import { trinkgeldPosition, trinkgeldSetzen, trinkgeldText } from "./-beleg-bewirtung.ts";
import { gespeicherteBewirtung } from "./-beleg-bewirtung-zustand.ts";
import type { Detail } from "./-beleg-vorschau.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";

/*
 * „Angaben zur Bewirtung“ am Beleg (#4055), nur bei einer Position der Kategorie Bewirtung von Geschäftspartnern: im
 * Entwurf Felder, am gebuchten Beleg die Werte, dort lassen sie sich ergänzen. Haben hält fest, wer sie wann bestätigt
 * hat; ob der Nachweis dem Finanzamt genügt, sagt der Abschnitt nicht.
 */

type Fassung = Detail["bewirtung"]["fassungen"][number];

const DOCS = "https://haben.app/belege-bewirtung.html";

/** Bekommt nach dem Bestätigen den Fokus: Der Knopf ist dann weg, und das Formular kann neu aufgesetzt sein */
const STAND_ID = "bewirtung-stand";
const ANLASS_ID = "bewirtung-anlass";
const AENDERN_ID = "bewirtung-aendern";

/** Was den Fokus hatte, verschwindet; er geht an das nächste sinnvolle Element (docs/barrierefreiheit.md) */
const fokus = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());

export function Bewirtung({ f, data, inhaber }: { f: DocumentFormState; data: Detail; inhaber: boolean }) {
  const [offen, setOffen] = useState(false);
  const { fassungen } = data.bewirtung;
  if (!f.bewirtung.vorhanden || data.zustand === "abgelegt" || data.zustand === "in_vorlage") return null;
  // Am gebuchten Beleg ergänzt der Inhaber; der stornierte bleibt, wie er ist
  const ergaenzbar = inhaber && f.locked && !data.cancellation;
  if (f.readOnly && !ergaenzbar && fassungen.length === 0) return null;
  const eingabe = !f.readOnly || (ergaenzbar && offen);
  const abbrechen = () => {
    f.bewirtung.zuruecksetzen();
    f.setDirty(false);
    setOffen(false);
    fokus(AENDERN_ID);
  };
  const oeffnen = () => {
    setOffen(true);
    fokus(ANLASS_ID);
  };
  return (
    <fieldset className="card" disabled={f.busy || f.running} style={{ margin: 0 }}>
      <legend className="card-legend">Angaben zur Bewirtung</legend>
      {eingabe ? (
        <Eingabe f={f} data={data} onFertig={() => setOffen(false)} onAbbrechen={abbrechen} />
      ) : (
        <Werte data={data}>
          {ergaenzbar && (
            <button id={AENDERN_ID} type="button" className="btn" onClick={oeffnen}>
              {fassungen.length > 0 ? "Angaben ändern" : "Angaben ergänzen"}
            </button>
          )}
        </Werte>
      )}
      {fassungen.length > 1 && <FruehereFassungen fassungen={fassungen.slice(1)} data={data} />}
    </fieldset>
  );
}

const FEHLT: Record<keyof Bewirtungsangaben, string> = {
  occasion: "Trag den Anlass ein.",
  participants: "Trag alle Teilnehmer ein, dich selbst und mindestens einen Gast.",
  place: "Trag den Ort ein.",
  day: "Wähle den Tag.",
};

const fehler = (angaben: Bewirtungsangaben) => {
  const fehlt = fehlendeBewirtungsangaben(angaben);
  const je = (feld: keyof Bewirtungsangaben) => (fehlt.includes(feld) ? FEHLT[feld] : null);
  return { occasion: je("occasion"), participants: je("participants"), place: je("place"), day: je("day") } satisfies FieldErrors<keyof Bewirtungsangaben>;
};

/** Bestätigen: im Entwurf erst speichern, was das Formular zeigt, damit die bestätigte Höhe die gespeicherte ist */
function useBestaetigen(f: DocumentFormState, { document: { id }, bewirtung: { fassungen } }: Detail, onFertig: () => void) {
  const router = useRouter();
  const confirm = useServerFn(confirmHospitalityFn);
  const { form, error, check } = useSubmitCheck(fehler(f.bewirtung.angaben));
  const bestaetigen = () => {
    if (!check() || (!f.locked && f.dirty && !f.speicherbar())) return;
    void f.run(async () => {
      await f.mitFeldfehlern(async () => {
        if (!f.locked && f.dirty) await f.persist({ mitBewirtung: false });
        await confirm({ data: { id, angaben: { ...f.bewirtung.angaben, version: f.version.current, gesehen: fassungen[0]?.id ?? null } } });
      });
      f.setDirty(false);
      onFertig();
      await router.invalidate({ sync: true });
      fokus(STAND_ID);
    });
  };
  return { form, error, bestaetigen };
}

function Eingabe({ f, data, onFertig, onAbbrechen }: { f: DocumentFormState; data: Detail; onFertig: () => void; onAbbrechen: () => void }) {
  const { felder, angaben, hinweis } = f.bewirtung;
  const { form, error, bestaetigen } = useBestaetigen(f, data, onFertig);
  const aendern = f.touch(f.bewirtung.aendern);
  // Enter im Feld schickte sonst das Belegformular ab; am gebuchten Beleg gibt es dort nichts zu speichern
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!f.locked || event.key !== "Enter") return;
    event.preventDefault();
    bestaetigen();
  };
  return (
    <div ref={form} className="stack">
      <div className="form-grid">
        <Field
          id={ANLASS_ID}
          label="Anlass"
          hint="Woran man den Bezug zum Geschäft erkennt, etwa „Abstimmung zum Relaunch der Website“."
          error={error("occasion")}
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => (
            <input
              {...control}
              value={felder.occasion}
              maxLength={500}
              autoComplete="off"
              onKeyDown={enter}
              onChange={(e) => aendern({ occasion: e.target.value })}
            />
          )}
        </Field>
        <Field
          label="Teilnehmer"
          hint="Je Zeile eine Person, bei Gästen mit Firma. Auch du zählst dazu."
          error={error("participants")}
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => (
            <textarea
              {...control}
              value={felder.participants}
              rows={3}
              autoComplete="off"
              autoCapitalize="words"
              spellCheck={false}
              onChange={(e) => aendern({ participants: e.target.value })}
            />
          )}
        </Field>
        <Field label="Ort" hint="Name der Gaststätte oder Adresse." error={error("place")}>
          {(control) => (
            <input
              {...control}
              value={felder.place ?? angaben.place}
              maxLength={200}
              autoComplete="off"
              onKeyDown={enter}
              onChange={(e) => aendern({ place: e.target.value })}
            />
          )}
        </Field>
        <Field label="Tag der Bewirtung" error={error("day")}>
          {(control) => <DatumFeld {...control} value={felder.day ?? angaben.day ?? ""} onChange={(day) => aendern({ day })} disabled={f.busy || f.running} />}
        </Field>
        <Trinkgeld f={f} />
      </div>
      <Stand data={data} hinweis={hinweis} />
      <div className="actions">
        {/* Das PDF zeigt den gespeicherten Stand; mit offenen Änderungen passte es nicht zum Formular */}
        {!f.locked && !f.dirty && <PdfLink data={data} />}
        {f.locked && (
          <button type="button" className="btn" onClick={onAbbrechen}>
            Abbrechen
          </button>
        )}
        {(f.locked || hinweis) && (
          <button type="button" className={f.locked ? "btn btn-primary" : "btn"} aria-describedby={STAND_ID} onClick={bestaetigen}>
            Angaben bestätigen
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Trinkgeld schreibt eine Position zu 0 % (#1975); bei § 13b, Erwerb und Abrechnungen gibt es sie nicht, gebucht steht sie
 * fest. Ein Komma am Ende („6,“) bleibt beim Tippen nur im Feld: Als Betrag wäre es unlesbar, und die Summen darüber
 * verschwänden für einen Tastendruck
 */
function Trinkgeld({ f }: { f: DocumentFormState }) {
  const [getippt, setGetippt] = useState<string | null>(null);
  if (f.locked || f.reverseCharge || f.abrechnung) return null;
  const position = trinkgeldPosition(f.positionen);
  return (
    <Field
      label={`Trinkgeld (${f.foreign ? f.currencyCode : "€"})`}
      hint={
        f.trinkgeldDaneben > 0
          ? "Steht nicht auf der Rechnung. Lass es dort quittieren oder heb einen anderen Nachweis auf."
          : "Für das Personal. Haben legt dafür eine eigene Position ohne Vorsteuer an."
      }
      error={position && f.error(`position-betrag-${position.key}`)}
    >
      {(control) => (
        <input
          {...control}
          className="num"
          inputMode="decimal"
          autoComplete="off"
          value={getippt ?? trinkgeldText(f.positionen)}
          onBlur={() => setGetippt(null)}
          onChange={(e) => {
            setGetippt(e.target.value);
            f.setPositionen(trinkgeldSetzen(f.positionen, e.target.value.replace(/[.,]\s*$/, ""), f.basis, f.steuerLautBeleg));
            f.setDirty(true);
          }}
        />
      )}
    </Field>
  );
}

/**
 * Wer die geltenden Angaben wann bestätigt hat, sonst was noch fehlt. Ohne Live-Region: Der Text wechselt beim Tippen. Der
 * Screenreader liest ihn am Knopf, nach dem Bestätigen mit dem Fokus
 */
function Stand({ data, hinweis }: { data: Detail; hinweis: string | null }) {
  return (
    <p id={STAND_ID} className="small" tabIndex={-1} style={{ margin: 0 }}>
      {hinweis ?? standText(data)}
      {hinweis && !data.document.lockedAt && " Du kannst trotzdem buchen und die Angaben später ergänzen."}
      {hinweis && " Beim Bestätigen hält Haben dein Benutzerkonto und den Zeitpunkt fest."} <NewTabLink href={DOCS}>Was das Finanzamt verlangt</NewTabLink>
    </p>
  );
}

const nachDemBuchen = (fassung: Fassung, { document: { lockedAt } }: Detail) => Boolean(lockedAt && fassung.createdAt > lockedAt);

/** „Bestätigt am 10.12.2026, 20:15 von Max Mustermann, nach dem Buchen“ */
function standText(data: Detail): string {
  const [fassung] = data.bewirtung.fassungen;
  if (!fassung) return "Zu diesem Beleg stehen Anlass und Teilnehmer nicht in Haben.";
  const { stand } = gespeicherteBewirtung(data);
  if (stand === "geaendert") return "Seit der letzten Bestätigung geändert, danach nicht bestätigt.";
  const person = fassung.createdByName ? ` von ${fassung.createdByName}` : "";
  const danach = nachDemBuchen(fassung, data) ? ", nach dem Buchen" : "";
  return `${stand === "bestaetigt" ? "Bestätigt" : "Eingetragen, nicht bestätigt"} am ${formatDateTime(fassung.createdAt)}${person}${danach}.`;
}

const WERT_LINKS = { textAlign: "left", overflowWrap: "anywhere", whiteSpace: "pre-wrap" } as const;

/** Am gebuchten Beleg: Name und Wert statt gesperrter Felder (DESIGN.md, Felder) */
function Werte({ data, children }: { data: Detail; children: ReactNode }) {
  const [fassung] = data.bewirtung.fassungen;
  const zeilen = fassung && [
    ["Anlass", fassung.occasion],
    ["Teilnehmer", fassung.participants.join("\n")],
    ["Ort", fassung.place],
    ["Tag der Bewirtung", fassung.day && formatDate(fassung.day)],
    ["Höhe", bewirtungshoeheText(gespeicherteBewirtung(data).betraege)],
  ];
  return (
    <>
      {zeilen && (
        <dl className="facts">
          {zeilen.map(([name, wert]) => (
            <div key={name} style={{ display: "contents" }}>
              <dt>{name}</dt>
              <dd style={WERT_LINKS}>{wert || "fehlt"}</dd>
            </div>
          ))}
        </dl>
      )}
      <p id={STAND_ID} className="small muted" tabIndex={-1} style={{ margin: 0 }}>
        {standText(data)}
      </p>
      <div className="actions">
        <PdfLink data={data} />
        {children}
      </div>
    </>
  );
}

function PdfLink({ data }: { data: Detail }) {
  if (data.bewirtung.fassungen.length === 0) return null;
  return (
    <a className="btn" href={`/api/bewirtungsbeleg/${data.document.id}`}>
      <Icon name="download" />
      Bewirtungsbeleg (PDF)
    </a>
  );
}

function FruehereFassungen({ fassungen, data }: { fassungen: Fassung[]; data: Detail }) {
  const [offen, setOffen] = useState(false);
  const entries = fassungen.map(
    (fassung): HistoryEntry => ({
      id: fassung.id,
      title: fassung.occasion || "Ohne Anlass",
      facts: [
        fassung.participants.join("; "),
        fassung.place,
        fassung.day && formatDate(fassung.day),
        bewirtungshoeheText(fassung),
        fassung.createdByName && `von ${fassung.createdByName}`,
        nachDemBuchen(fassung, data) && "nach dem Buchen",
      ],
      // Ohne Farbe: Diese Fassung gilt nicht mehr
      status: { label: fassung.confirmed ? "Bestätigt" : "Eingetragen", tone: "neutral", detail: formatDateTime(fassung.createdAt) },
    }),
  );
  return (
    <Accordion inKarte>
      <EinklappAbschnitt
        id="bewirtung-fassungen"
        titel="Frühere Fassungen"
        name="Frühere Fassungen der Angaben zur Bewirtung"
        kurz={String(fassungen.length)}
        offen={offen}
        onOffen={setOffen}
        ebene={2}
      >
        <HistoryList entries={entries} noun="Fassungen" title="Frühere Fassungen" />
      </EinklappAbschnitt>
    </Accordion>
  );
}

/** Absatz im Dialog „Beleg buchen?“: Haben warnt und sperrt nicht */
export function BewirtungVorBuchen({ f }: { f: DocumentFormState }) {
  const { hinweisVorBuchen: hinweis, angaben } = f.bewirtung;
  if (!hinweis) return null;
  const unvollstaendig = fehlendeBewirtungsangaben(angaben).length > 0;
  return (
    <p>
      <strong>Bewirtung:</strong> {hinweis}{" "}
      {unvollstaendig
        ? "Ohne diese Angaben kann das Finanzamt die Kosten streichen. Du kannst trotzdem buchen und sie danach ergänzen; Haben zeigt dann den späteren Zeitpunkt."
        : "Du kannst trotzdem buchen und danach bestätigen; Haben zeigt dann den späteren Zeitpunkt."}
    </p>
  );
}
